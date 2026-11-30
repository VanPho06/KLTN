import { createHash } from 'node:crypto';
import { Types, mongo, type Connection, type ClientSession } from 'mongoose';
import type { ClinicalContext } from '../../../application/ports/clinical-context.port.js';
import type {
  PrescriptionRevocationRepository,
  PrescriptionRevokeCommand,
  PrescriptionRevokeSummary,
  PrescriptionRevokeResult,
  PrescriptionRevokeReadiness,
} from '../../../application/ports/prescription-revocation.repository.js';
import { ClinicalError } from '../../../application/errors/clinical.error.js';
import { storedDiagnoses } from '../../../domain/clinical-diagnosis.js';
import {
  ClinicalRecordModel,
  type ClinicalRecordDocument,
} from './models/clinical-record.model.js';
import type { PrescriptionDocument } from './models/prescription.model.js';
import {
  loadPrescriptionById,
  revokedPrescriptionView,
  hashPrescriptionRevocation,
} from './prescription-signature-data.js';
interface Receipt {
  _id: Types.ObjectId;
  facilityId: Types.ObjectId;
  visitId: Types.ObjectId;
  patientId: Types.ObjectId;
  recordId: Types.ObjectId;
  prescriptionId: Types.ObjectId;
  actorAccountId: Types.ObjectId;
  actorStaffId: Types.ObjectId;
  idempotencyKey: string;
  requestHash: string;
  createdAt: Date;
  summary: PrescriptionRevokeSummary;
}
const tx = {
  readPreference: 'primary',
  readConcern: { level: 'snapshot' },
  writeConcern: { w: 'majority' },
  maxCommitTimeMS: 5000,
} as const;
export class MongoPrescriptionRevocationRepository implements PrescriptionRevocationRepository {
  constructor(
    private readonly connection: Connection,
    private readonly clock: () => Date = () => new Date(),
  ) {}
  private db() {
    const d = this.connection.db;
    if (!d || d.databaseName !== 'shms_clinical')
      throw new ClinicalError('CLINICAL_UNAVAILABLE', 'Storage S3 chưa sẵn sàng');
    return d;
  }
  private scope(c: ClinicalContext) {
    if (c.actor.facilityId !== c.visit.facilityId || c.actor.staffId !== c.visit.doctorId)
      throw new ClinicalError('VISIT_NOT_FOUND', 'Không tìm thấy lượt được phân công');
    if (
      c.visit.mode !== 'IN_PERSON' ||
      !['IN_EXAMINATION', 'WAITING_RESULTS', 'CLINICALLY_COMPLETED', 'CLOSED'].includes(
        c.visit.status,
      )
    )
      throw new ClinicalError('INVALID_VISIT_STATE', 'Trạng thái lượt khám không cho phép');
    return {
      facilityId: new Types.ObjectId(c.actor.facilityId),
      visitId: new Types.ObjectId(c.visit.id),
    };
  }
  private async record(c: ClinicalContext, session: ClientSession) {
    const r = await this.db()
      .collection<ClinicalRecordDocument>('clinical_records')
      .findOne(this.scope(c), { session, maxTimeMS: 2000 });
    if (!r) throw new ClinicalError('RECORD_NOT_FOUND', 'Chưa có phiếu khám');
    try {
      if (
        !(r._id instanceof Types.ObjectId) ||
        !(r.patientId instanceof Types.ObjectId) ||
        !r.patientId.equals(c.visit.patientId) ||
        !Number.isSafeInteger(r.version)
      )
        throw Error('scope');
      await new ClinicalRecordModel(r).validate();
      storedDiagnoses(r.draftDiagnoses);
    } catch {
      throw new ClinicalError('RECORD_DATA_INCONSISTENT', 'Phiếu khám không hợp lệ');
    }
    return r;
  }
  private async prescription(
    c: ClinicalContext,
    id: string,
    recordId: string,
    session: ClientSession,
  ) {
    const p = await loadPrescriptionById(this.db(), c, recordId, id, session);
    if (!p || p._id.toHexString() !== id)
      throw new ClinicalError('PRESCRIPTION_NOT_FOUND', 'Không tìm thấy toa thuộc lượt khám');
    return p;
  }

  private blockers(
    r: ClinicalRecordDocument,
    p: PrescriptionDocument,
    c: ClinicalContext,
  ): string[] {
    const blockers: string[] = [];
    if (p.status === 'DRAFT') blockers.push('PRESCRIPTION_NOT_SIGNED');
    if (p.status === 'REVOKED') blockers.push('PRESCRIPTION_ALREADY_REVOKED');
    if (!p.doctorId.equals(c.actor.staffId)) blockers.push('PRESCRIPTION_AUTHOR_MISMATCH');
    if (
      !['IN_PROGRESS', 'SIGNED', 'AMENDED'].includes(r.status) ||
      (['CLINICALLY_COMPLETED', 'CLOSED'].includes(c.visit.status) &&
        !['SIGNED', 'AMENDED'].includes(r.status))
    )
      blockers.push('INVALID_RECORD_STATE');
    if (r.version >= 2147483647 || p.version >= 2147483647) blockers.push('VERSION_LIMIT_REACHED');
    return blockers;
  }
  async readiness(c: ClinicalContext, id: string): Promise<PrescriptionRevokeReadiness> {
    this.scope(c);
    return this.connection.transaction(async (session) => {
      const r = await this.record(c, session),
        p = await this.prescription(c, id, r._id.toHexString(), session);
      const blockers = this.blockers(r, p, c);
      const pharmacyGuard=await this.db().collection('prescription_pharmacy_fences').findOne({_id:p._id},{session});
      if(pharmacyGuard?.reservationId)blockers.push('PRESCRIPTION_PHARMACY_LOCKED');
      return {
        policyVersion: 'prescription-revoke-v1',
        canRevoke: blockers.length === 0,
        blockers,
        prescriptionId: id,
        prescriptionStatus: p.status,
        prescriptionVersion: p.version,
        recordVersion: r.version,
        visitVersion: c.visit.version,
        demoOnly: p.demoOnly,
      };
    }, tx);
  }
  private receiptFilter(c: ClinicalContext, x: PrescriptionRevokeCommand) {
    return {
      facilityId: new Types.ObjectId(c.actor.facilityId),
      actorAccountId: new Types.ObjectId(c.actor.accountId),
      idempotencyKey: x.idempotencyKey,
    };
  }
  private hash(c: ClinicalContext, id: string, x: PrescriptionRevokeCommand) {
    return createHash('sha256')
      .update(
        JSON.stringify([
          'shms:prescription-revoke-request:v1',
          c.visit.id,
          id,
          x.expectedRecordVersion,
          x.expectedVisitVersion,
          x.expectedPrescriptionVersion,
          x.reason,
          x.confirmed,
        ]),
      )
      .digest('hex');
  }
  private summary(p: PrescriptionDocument): PrescriptionRevokeSummary {
    const v = p.revocation!;
    return {
      operationId: v.operationId.toHexString(),
      prescriptionId: p._id.toHexString(),
      prescriptionNo: p.prescriptionNo,
      status: 'REVOKED',
      prescriptionVersion: p.version,
      clinicalRecordId: p.clinicalRecordId.toHexString(),
      recordVersion: v.recordVersionAtRevoke + 1,
      visitId: p.visitId.toHexString(),
      visitVersionAtRevoke: v.visitVersionAtRevoke,
      revokedAt: p.revokedAt!.toISOString(),
      revokedBy: v.actorStaffId.toHexString(),
      reason: p.revokeReason!,
      signedContentHash: p.signature!.contentHash,
      revocationContentHash: v.contentHash,
      demoOnly: p.demoOnly,
    };
  }
  private async replay(
    receipt: Receipt,
    c: ClinicalContext,
    id: string,
    x: PrescriptionRevokeCommand,
    session: ClientSession,
  ): Promise<PrescriptionRevokeResult> {
    if (receipt.requestHash !== this.hash(c, id, x))
      throw new ClinicalError('IDEMPOTENCY_CONFLICT', 'Key đã dùng cho yêu cầu hủy khác');
    try {
      if (
        !(receipt._id instanceof Types.ObjectId) ||
        !receipt.facilityId.equals(c.actor.facilityId) ||
        !receipt.visitId.equals(c.visit.id) ||
        !receipt.patientId.equals(c.visit.patientId) ||
        !receipt.actorAccountId.equals(c.actor.accountId) ||
        !receipt.actorStaffId.equals(c.actor.staffId) ||
        !receipt.prescriptionId.equals(id) ||
        !(receipt.createdAt instanceof Date)
      )
        throw Error('Receipt scope');
      const p = await this.prescription(c, id, receipt.recordId.toHexString(), session);
      if (p.status !== 'REVOKED') throw Error('Missing revocation');
      const v = p.revocation!,
        expected = this.summary(p);
      if (
        !v.operationId.equals(receipt._id) ||
        !v.actorAccountId.equals(c.actor.accountId) ||
        !v.actorStaffId.equals(c.actor.staffId) ||
        v.signedPrescriptionVersion !== x.expectedPrescriptionVersion ||
        v.recordVersionAtRevoke !== x.expectedRecordVersion ||
        v.visitVersionAtRevoke !== x.expectedVisitVersion ||
        p.revokeReason !== x.reason ||
        receipt.createdAt.toISOString() !== p.revokedAt!.toISOString() ||
        Object.keys(expected).some(
          (k) =>
            receipt.summary[k as keyof PrescriptionRevokeSummary] !==
            expected[k as keyof PrescriptionRevokeSummary],
        )
      )
        throw Error('Receipt content');
      return { summary: expected, replayed: true };
    } catch {
      throw new ClinicalError(
        'PRESCRIPTION_DATA_INCONSISTENT',
        'Receipt hủy toa không khớp dữ liệu',
      );
    }
  }
  async revoke(
    c: ClinicalContext,
    id: string,
    x: PrescriptionRevokeCommand,
    correlationId: string,
  ): Promise<PrescriptionRevokeResult> {
    const filter = this.scope(c),
      d = this.db();
    try {
      return await this.connection.transaction(async (session) => {
        const receipts = d.collection<Receipt>('prescription_revoke_requests');
        const prior = await receipts.findOne(this.receiptFilter(c, x), { session });
        if (prior) return this.replay(prior, c, id, x, session);
        if (c.visit.version !== x.expectedVisitVersion)
          throw new ClinicalError('VERSION_CONFLICT', 'Lượt khám đã thay đổi');
        const r = await this.record(c, session),
          p = await this.prescription(c, id, r._id.toHexString(), session);
        if (p.status === 'REVOKED')
          throw new ClinicalError(
            'PRESCRIPTION_ALREADY_REVOKED',
            'Toa đã hủy; không hủy lại bằng key mới',
          );
        if (p.status !== 'SIGNED')
          throw new ClinicalError('PRESCRIPTION_NOT_SIGNED', 'Chỉ hủy toa đã ký');
        if (r.version !== x.expectedRecordVersion || p.version !== x.expectedPrescriptionVersion)
          throw new ClinicalError(
            'VERSION_CONFLICT',
            'Phiếu/toa đã thay đổi; đọc lại trước khi hủy',
          );
        const blockers = this.blockers(r, p, c);
        if (blockers.length)
          throw new ClinicalError(
            'PRESCRIPTION_REVOCATION_NOT_ALLOWED',
            'Chưa đủ điều kiện hủy toa',
            { missingFields: [], blockers },
          );
        const now = this.clock();
        if (
          !(now instanceof Date) ||
          !Number.isFinite(+now) ||
          now < p.updatedAt ||
          now < r.updatedAt
        )
          throw new ClinicalError('CLINICAL_UNAVAILABLE', 'Đồng hồ hủy không hợp lệ');
        const op = new Types.ObjectId(),
          revoked: PrescriptionDocument = {
            ...p,
            status: 'REVOKED',
            version: p.version + 1,
            updatedAt: now,
            revokedAt: now,
            revokeReason: x.reason,
            revocation: {
              schemaVersion: 1,
              operationId: op,
              actorAccountId: new Types.ObjectId(c.actor.accountId),
              actorStaffId: new Types.ObjectId(c.actor.staffId),
              recordVersionAtRevoke: r.version,
              visitVersionAtRevoke: c.visit.version,
              signedPrescriptionVersion: p.version,
              contentHash: '',
            },
          };
        revoked.revocation!.contentHash = hashPrescriptionRevocation(revoked);
        await revokedPrescriptionView(revoked, c, r._id.toHexString());
        // Serialize revocation against S5's independent pharmacy fence. Do not alter signed content.
        const pharmacyGuard=await d.collection('prescription_pharmacy_fences').findOneAndUpdate({_id:p._id},{$setOnInsert:{facilityId:p.facilityId},$inc:{fence:1}},{session,upsert:true,returnDocument:'after'});
        if(!pharmacyGuard||pharmacyGuard.reservationId)throw new ClinicalError('PRESCRIPTION_REVOCATION_NOT_ALLOWED','Đơn đã khóa bởi nhà thuốc; cần đối soát trước khi hủy');
        // A shared record version fences this operation against edits, signing and amendments.
        // Only version/updatedAt change; clinical signature and snapshots remain untouched.
        const recordWrite = await d
          .collection<ClinicalRecordDocument>('clinical_records')
          .updateOne(
            {
              ...filter,
              _id: r._id,
              patientId: r.patientId,
              status: r.status,
              version: x.expectedRecordVersion,
              latestSignedVersionId: r.latestSignedVersionId,
              signedAt: r.signedAt,
              signedBy: r.signedBy,
            },
            { $inc: { version: 1 }, $set: { updatedAt: now } },
            { session },
          );
        if (recordWrite.matchedCount !== 1 || recordWrite.modifiedCount !== 1)
          throw new ClinicalError('VERSION_CONFLICT', 'Phiếu vừa thay đổi');
        const rxWrite = await d.collection<PrescriptionDocument>('prescriptions').updateOne(
          {
            ...filter,
            _id: p._id,
            patientId: r.patientId,
            clinicalRecordId: r._id,
            status: 'SIGNED',
            doctorId: new Types.ObjectId(c.actor.staffId),
            signedBy: p.signedBy,
            version: x.expectedPrescriptionVersion,
          },
          {
            $inc: { version: 1 },
            $set: {
              status: 'REVOKED',
              updatedAt: now,
              revokedAt: now,
              revokeReason: x.reason,
              revocation: revoked.revocation!,
            },
          },
          { session },
        );
        if (rxWrite.matchedCount !== 1 || rxWrite.modifiedCount !== 1)
          throw new ClinicalError('VERSION_CONFLICT', 'Toa vừa thay đổi');
        const summary = this.summary(revoked);
        await d.collection('audit_events').insertOne(
          {
            _id: new Types.ObjectId(),
            facilityId: r.facilityId,
            actorId: new Types.ObjectId(c.actor.accountId),
            actorRoleSnapshot: 'DOCTOR',
            action: 'PRESCRIPTION_REVOKED',
            targetType: 'PRESCRIPTION',
            targetId: id,
            outcome: 'SUCCESS',
            reason: x.reason,
            correlationId,
            occurredAt: now,
            createdAt: now,
            metadata: {
              staffId: c.actor.staffId,
              visitId: c.visit.id,
              operationId: summary.operationId,
              beforeVersion: p.version,
              afterVersion: revoked.version,
              recordVersion: summary.recordVersion,
              signedContentHash: summary.signedContentHash,
              revocationContentHash: summary.revocationContentHash,
              demoOnly: p.demoOnly,
              policyVersion: 'prescription-revoke-v1',
            },
          },
          { session },
        );
        await receipts.insertOne(
          {
            _id: op,
            ...this.receiptFilter(c, x),
            visitId: r.visitId,
            patientId: r.patientId,
            recordId: r._id,
            prescriptionId: p._id,
            actorStaffId: new Types.ObjectId(c.actor.staffId),
            requestHash: this.hash(c, id, x),
            createdAt: now,
            summary,
          },
          { session },
        );
        return { summary, replayed: false };
      }, tx);
    } catch (e: unknown) {
      if (e instanceof mongo.MongoServerError && e.code === 11000) {
        if (
          e.keyPattern?.facilityId === 1 &&
          e.keyPattern?.actorAccountId === 1 &&
          e.keyPattern?.idempotencyKey === 1 &&
          Object.keys(e.keyPattern).length === 3
        ) {
          const previous = await this.connection.transaction(async (session) => {
            const prior = await d
              .collection<Receipt>('prescription_revoke_requests')
              .findOne(this.receiptFilter(c, x), { session });
            return prior ? this.replay(prior, c, id, x, session) : null;
          }, tx);
          if (previous) return previous;
          throw new ClinicalError(
            'CLINICAL_UNAVAILABLE',
            'Chưa đọc được receipt hủy; gửi lại nguyên key/body',
          );
        }
        if (e.keyPattern?.prescriptionId === 1 && Object.keys(e.keyPattern).length === 1)
          throw new ClinicalError('PRESCRIPTION_ALREADY_REVOKED', 'Toa đã hủy bởi yêu cầu khác');
      }
      throw e;
    }
  }
}
