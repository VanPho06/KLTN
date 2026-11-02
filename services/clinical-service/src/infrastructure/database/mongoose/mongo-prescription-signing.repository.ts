import { createHash } from 'node:crypto';
import { Types, mongo, type Connection, type ClientSession } from 'mongoose';
import type { ClinicalContext } from '../../../application/ports/clinical-context.port.js';
import type { PrescribingDrug } from '../../../application/ports/prescribing-drug-catalog.port.js';
import type {
  PrescriptionSigningRepository,
  PrescriptionSignCommand,
  PrescriptionSignSummary,
  PrescriptionSignResult,
  PrescriptionSignReadiness,
} from '../../../application/ports/prescription-signing.repository.js';
import { ClinicalError } from '../../../application/errors/clinical.error.js';
import { comparePrescriptionCatalog } from '../../../application/validation/prescription-catalog.js';
import { evaluateSignReadiness } from '../../../domain/clinical-signing-policy.js';
import { storedDiagnoses } from '../../../domain/clinical-diagnosis.js';
import {
  ClinicalRecordModel,
  type ClinicalRecordDocument,
} from './models/clinical-record.model.js';
import type { PrescriptionDocument } from './models/prescription.model.js';
import {
  revokedPrescriptionView,
  originalSignedPrescription,
  loadPrescriptionById,
  loadVisitPrescriptions,
  signedPrescriptionView,
  hashSignedPrescription,
} from './prescription-signature-data.js';
import { prescriptionView } from './prescription-base-data.js';
import { activeAlerts, alertReview, readAlertSet, lockAlertSet } from './patient-alert-data.js';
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
  summary: PrescriptionSignSummary;
}
const tx = {
  readPreference: 'primary',
  readConcern: { level: 'snapshot' },
  writeConcern: { w: 'majority' },
  maxCommitTimeMS: 5000,
} as const;
export class MongoPrescriptionSigningRepository implements PrescriptionSigningRepository {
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
  private async view(p: PrescriptionDocument, c: ClinicalContext, recordId: string) {
    if (p.status === 'REVOKED') return revokedPrescriptionView(p, c, recordId);
    return p.status === 'SIGNED'
      ? signedPrescriptionView(p, c, recordId)
      : prescriptionView(p, c, recordId);
  }
  private blockers(r: ClinicalRecordDocument, p: PrescriptionDocument, c: ClinicalContext) {
    const ready = evaluateSignReadiness(r, c.visit),
      blockers = [...ready.blockers];
    if (p.status !== 'DRAFT')
      blockers.push(
        p.status === 'REVOKED' ? 'PRESCRIPTION_ALREADY_REVOKED' : 'PRESCRIPTION_ALREADY_SIGNED',
      );
    if (!p.items.length) blockers.push('PRESCRIPTION_EMPTY');
    if (!p.doctorId.equals(c.actor.staffId)) blockers.push('PRESCRIPTION_AUTHOR_MISMATCH');
    if (p.version >= 2147483647) blockers.push('VERSION_LIMIT_REACHED');
    return { missingFields: ready.missingFields, blockers };
  }
  async list(c: ClinicalContext) {
    this.scope(c);
    return this.connection.transaction(async (session) => {
      const r = await this.record(c, session),
        rows = await loadVisitPrescriptions(this.db(), c, r._id.toHexString(), session);
      const prescriptions = [];
      for (const p of [...rows].reverse())
        prescriptions.push(await this.view(p, c, r._id.toHexString()));
      return {
        recordVersion: r.version,
        visitVersion: c.visit.version,
        prescriptions,
      };
    }, tx);
  }
  async read(c: ClinicalContext, id: string) {
    this.scope(c);
    return this.connection.transaction(async (session) => {
      const r = await this.record(c, session),
        p = await this.prescription(c, id, r._id.toHexString(), session);
      return this.view(p, c, r._id.toHexString());
    }, tx);
  }
  async readiness(c: ClinicalContext, id: string): Promise<PrescriptionSignReadiness> {
    this.scope(c);
    return this.connection.transaction(async (session) => {
      const r = await this.record(c, session),
        p = await this.prescription(c, id, r._id.toHexString(), session),
        scope = { facilityId: r.facilityId, patientId: r.patientId };
      const state = await readAlertSet(this.db(), session, scope),
        alerts = await activeAlerts(this.db(), session, scope),
        v = await this.view(p, c, r._id.toHexString()),
        check = this.blockers(r, p, c);
      return {
        policyVersion: 'prescription-sign-v1',
        canSign: check.blockers.length === 0,
        ...check,
        recordVersion: r.version,
        visitVersion: c.visit.version,
        prescriptionVersion: p.version,
        prescriptionId: id,
        items: v.items,
        diagnoses: storedDiagnoses(r.draftDiagnoses),
        alertReview: alertReview(scope, state?.revision ?? 0, alerts),
        demoOnly: p.demoOnly,
      };
    }, tx);
  }
  private receiptFilter(c: ClinicalContext, x: PrescriptionSignCommand) {
    return {
      facilityId: new Types.ObjectId(c.actor.facilityId),
      actorAccountId: new Types.ObjectId(c.actor.accountId),
      idempotencyKey: x.idempotencyKey,
    };
  }
  private hash(c: ClinicalContext, id: string, x: PrescriptionSignCommand) {
    return createHash('sha256')
      .update(
        JSON.stringify([
          'shms:prescription-sign-request:v1',
          c.visit.id,
          id,
          x.expectedRecordVersion,
          x.expectedVisitVersion,
          x.expectedPrescriptionVersion,
          x.expectedAlertRevision,
          x.confirmed,
        ]),
      )
      .digest('hex');
  }
  private async checkedReplay(
    receipt: Receipt,
    c: ClinicalContext,
    id: string,
    x: PrescriptionSignCommand,
    session: ClientSession,
  ): Promise<PrescriptionSignResult> {
    if (receipt.requestHash !== this.hash(c, id, x))
      throw new ClinicalError('IDEMPOTENCY_CONFLICT', 'Key đã dùng cho yêu cầu ký khác');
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
        throw Error('Scope');
      const stored = await this.prescription(c, id, receipt.recordId.toHexString(), session);
      const p = originalSignedPrescription(stored);
      if (p.status !== 'SIGNED') throw Error('Missing signed prescription');
      const view = await signedPrescriptionView(p, c, receipt.recordId.toHexString());
      const expected: PrescriptionSignSummary = {
        operationId: receipt._id.toHexString(),
        prescriptionId: id,
        prescriptionNo: p.prescriptionNo,
        prescriptionVersion: p.version,
        clinicalRecordId: p.clinicalRecordId.toHexString(),
        recordVersion: x.expectedRecordVersion + 1,
        visitId: c.visit.id,
        visitVersionAtSign: x.expectedVisitVersion,
        signedAt: view.signedAt,
        signedBy: view.signedBy,
        contentHash: view.signature.contentHash,
        demoOnly: p.demoOnly,
      };
      if (
        p.version !== x.expectedPrescriptionVersion + 1 ||
        p.signature!.recordVersionAtSign !== x.expectedRecordVersion ||
        p.signature!.visitVersionAtSign !== x.expectedVisitVersion ||
        p.signature!.alertRevision !== x.expectedAlertRevision ||
        !p.signature!.actorAccountId.equals(c.actor.accountId) ||
        receipt.createdAt.toISOString() !== view.signedAt ||
        Object.keys(expected).some(
          (k) =>
            receipt.summary[k as keyof PrescriptionSignSummary] !==
            expected[k as keyof PrescriptionSignSummary],
        )
      )
        throw Error('Receipt mismatch');
      return { summary: expected, replayed: true };
    } catch {
      throw new ClinicalError('PRESCRIPTION_DATA_INCONSISTENT', 'Receipt ký toa không khớp bản ký');
    }
  }
  async replay(c: ClinicalContext, id: string, x: PrescriptionSignCommand) {
    this.scope(c);
    return this.connection.transaction(async (session) => {
      const prior = await this.db()
        .collection<Receipt>('prescription_sign_requests')
        .findOne(this.receiptFilter(c, x), { session, maxTimeMS: 2000 });
      return prior ? this.checkedReplay(prior, c, id, x, session) : null;
    }, tx);
  }
  async sign(
    c: ClinicalContext,
    id: string,
    x: PrescriptionSignCommand,
    drugs: readonly PrescribingDrug[],
    correlationId: string,
  ): Promise<PrescriptionSignResult> {
    const filter = this.scope(c),
      d = this.db();
    try {
      return await this.connection.transaction(async (session) => {
        const receipts = d.collection<Receipt>('prescription_sign_requests'),
          prior = await receipts.findOne(this.receiptFilter(c, x), { session });
        if (prior) return this.checkedReplay(prior, c, id, x, session);
        if (c.visit.status !== 'IN_EXAMINATION')
          throw new ClinicalError('INVALID_VISIT_STATE', 'Chỉ ký toa mới khi đang khám');
        if (c.visit.version !== x.expectedVisitVersion)
          throw new ClinicalError('VERSION_CONFLICT', 'Lượt khám đã thay đổi');
        const r = await this.record(c, session),
          p = await this.prescription(c, id, r._id.toHexString(), session);
        if (p.status !== 'DRAFT')
          throw new ClinicalError(
            p.status === 'REVOKED' ? 'PRESCRIPTION_ALREADY_REVOKED' : 'PRESCRIPTION_ALREADY_SIGNED',
            'Toa đã ký/hủy, không ký lại bằng key mới',
          );
        if (r.version !== x.expectedRecordVersion || p.version !== x.expectedPrescriptionVersion)
          throw new ClinicalError(
            'VERSION_CONFLICT',
            'Phiếu/toa đã thay đổi, tải lại để đối chiếu',
          );
        const ready = this.blockers(r, p, c);
        if (ready.blockers.length)
          throw new ClinicalError(
            'PRESCRIPTION_SIGNING_REQUIREMENTS_NOT_MET',
            'Toa/phiếu chưa đủ điều kiện dữ liệu để ký',
            ready,
          );
        const view = await prescriptionView(p, c, r._id.toHexString()),
          review = comparePrescriptionCatalog(view.items, drugs);
        if (review.missingDrugIds.length)
          throw new ClinicalError('DRUG_NOT_AVAILABLE', 'Sản phẩm không còn trong danh mục');
        if (review.changedDrugIds.length)
          throw new ClinicalError(
            'PRESCRIPTION_CATALOG_CHANGED',
            'Danh mục đã thay đổi; tải lại, kiểm tra và lưu toa trước khi ký',
          );
        const now = this.clock();
        if (
          !(now instanceof Date) ||
          !Number.isFinite(+now) ||
          now < r.updatedAt ||
          now < p.updatedAt
        )
          throw new ClinicalError('CLINICAL_UNAVAILABLE', 'Đồng hồ ký không hợp lệ');
        // A patient-level write fence serializes signing with alert changes from other visits.
        const scope = { facilityId: r.facilityId, patientId: r.patientId },
          alertState = await lockAlertSet(d, session, scope, now);
        if (alertState.revision !== x.expectedAlertRevision)
          throw new ClinicalError(
            'ALERT_REVIEW_STALE',
            'Cảnh báo đã thay đổi; đọc lại và xác nhận',
          );
        const alerts = await activeAlerts(d, session, scope),
          signed: PrescriptionDocument = {
            ...p,
            status: 'SIGNED',
            version: p.version + 1,
            updatedAt: now,
            signedAt: now,
            signedBy: new Types.ObjectId(c.actor.staffId),
            signature: {
              schemaVersion: p.replacement ? 2 : 1,
              recordVersionAtSign: r.version,
              visitVersionAtSign: c.visit.version,
              actorAccountId: new Types.ObjectId(c.actor.accountId),
              patientSnapshot: { ...c.visit.patientSnapshot },
              diagnoses: storedDiagnoses(r.draftDiagnoses),
              alertRevision: alertState.revision,
              alertSnapshot: alerts,
              contentHash: '',
            },
          };
        signed.signature!.contentHash = hashSignedPrescription(signed);
        const signedView = await signedPrescriptionView(signed, c, r._id.toHexString());
        // Competes with draft edits and clinical-record signing through the same record version.
        const changedRecord = await d
          .collection<ClinicalRecordDocument>('clinical_records')
          .updateOne(
            {
              ...filter,
              _id: r._id,
              patientId: r.patientId,
              version: x.expectedRecordVersion,
              status: 'IN_PROGRESS',
              latestSignedVersionId: null,
              signedAt: null,
              signedBy: null,
            },
            { $inc: { version: 1 }, $set: { updatedAt: now } },
            { session },
          );
        if (changedRecord.matchedCount !== 1 || changedRecord.modifiedCount !== 1)
          throw new ClinicalError('VERSION_CONFLICT', 'Phiếu vừa được sửa hoặc ký');
        const changedRx = await d.collection<PrescriptionDocument>('prescriptions').updateOne(
          {
            ...filter,
            _id: p._id,
            clinicalRecordId: r._id,
            patientId: r.patientId,
            doctorId: new Types.ObjectId(c.actor.staffId),
            status: 'DRAFT',
            version: x.expectedPrescriptionVersion,
          },
          {
            $set: {
              status: 'SIGNED',
              signedAt: now,
              signedBy: signed.signedBy,
              updatedAt: now,
              signature: signed.signature!,
            },
            $inc: { version: 1 },
          },
          { session },
        );
        if (changedRx.matchedCount !== 1 || changedRx.modifiedCount !== 1)
          throw new ClinicalError('VERSION_CONFLICT', 'Toa vừa được sửa hoặc ký');
        const op = new Types.ObjectId(),
          summary: PrescriptionSignSummary = {
            operationId: op.toHexString(),
            prescriptionId: id,
            prescriptionNo: p.prescriptionNo,
            prescriptionVersion: signed.version,
            clinicalRecordId: r._id.toHexString(),
            recordVersion: r.version + 1,
            visitId: c.visit.id,
            visitVersionAtSign: c.visit.version,
            signedAt: signedView.signedAt,
            signedBy: signedView.signedBy,
            contentHash: signedView.signature.contentHash,
            demoOnly: signed.demoOnly,
          };
        await d.collection('audit_events').insertOne(
          {
            _id: new Types.ObjectId(),
            facilityId: r.facilityId,
            actorId: new Types.ObjectId(c.actor.accountId),
            actorRoleSnapshot: 'DOCTOR',
            action: 'PRESCRIPTION_SIGNED',
            targetType: 'PRESCRIPTION',
            targetId: id,
            outcome: 'SUCCESS',
            reason: null,
            correlationId,
            occurredAt: now,
            createdAt: now,
            metadata: {
              staffId: c.actor.staffId,
              visitId: c.visit.id,
              operationId: summary.operationId,
              beforeVersion: p.version,
              afterVersion: signed.version,
              recordVersion: summary.recordVersion,
              contentHash: summary.contentHash,
              demoOnly: summary.demoOnly,
              policyVersion: 'prescription-sign-v1',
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
          const prior = await this.replay(c, id, x);
          if (prior) return prior;
          throw new ClinicalError(
            'CLINICAL_UNAVAILABLE',
            'Chưa đọc được receipt ký; gửi lại nguyên key/body',
          );
        }
        if (
          e.keyPattern?.facilityId === 1 &&
          e.keyPattern?.visitId === 1 &&
          Object.keys(e.keyPattern).length === 2
        )
          throw new ClinicalError(
            'VERSION_CONFLICT',
            'Lượt khám vừa có toa đã ký; tải lại để kiểm tra',
          );
        if (e.keyPattern?.prescriptionId === 1 && Object.keys(e.keyPattern).length === 1)
          throw new ClinicalError('PRESCRIPTION_ALREADY_SIGNED', 'Toa đã được ký bởi yêu cầu khác');
      }
      throw e;
    }
  }
}
