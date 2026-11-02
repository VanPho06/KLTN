import { createHash } from 'node:crypto';
import { Types, mongo, type Connection, type ClientSession } from 'mongoose';
import type { ClinicalContext } from '../../../application/ports/clinical-context.port.js';
import type { PrescribingDrug } from '../../../application/ports/prescribing-drug-catalog.port.js';
import type {
  PrescriptionReplacementRepository,
  PrescriptionReplaceCommand,
  PrescriptionReplaceSummary,
  PrescriptionReplaceResult,
  PrescriptionReplaceReadiness,
} from '../../../application/ports/prescription-replacement.repository.js';
import { ClinicalError } from '../../../application/errors/clinical.error.js';
import { canonicalPrescriptionItems } from '../../../domain/prescription-draft.js';
import { storedDiagnoses } from '../../../domain/clinical-diagnosis.js';
import {
  MAX_PRESCRIPTIONS_PER_VISIT,
  PRESCRIPTION_REPLACEMENT_POLICY,
} from '../../../domain/prescription-replacement.js';
import {
  ClinicalRecordModel,
  type ClinicalRecordDocument,
} from './models/clinical-record.model.js';
import type { PrescriptionDocument } from './models/prescription.model.js';
import { loadVisitPrescriptions } from './prescription-signature-data.js';
import { prescriptionView, checkedDrug } from './prescription-base-data.js';
interface Receipt {
  _id: Types.ObjectId;
  facilityId: Types.ObjectId;
  visitId: Types.ObjectId;
  patientId: Types.ObjectId;
  recordId: Types.ObjectId;
  sourcePrescriptionId: Types.ObjectId;
  prescriptionId: Types.ObjectId;
  actorAccountId: Types.ObjectId;
  actorStaffId: Types.ObjectId;
  idempotencyKey: string;
  requestHash: string;
  createdAt: Date;
  summary: PrescriptionReplaceSummary;
}
const tx = {
  readPreference: 'primary',
  readConcern: { level: 'snapshot' },
  writeConcern: { w: 'majority' },
  maxCommitTimeMS: 5000,
} as const;
export class MongoPrescriptionReplacementRepository implements PrescriptionReplacementRepository {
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
  private source(rows: PrescriptionDocument[], id: string) {
    const p = rows.find((r) => r._id.toHexString() === id);
    if (!p)
      throw new ClinicalError('PRESCRIPTION_NOT_FOUND', 'Không tìm thấy toa nguồn thuộc lượt khám');
    return p;
  }
  private blockers(
    c: ClinicalContext,
    r: ClinicalRecordDocument,
    p: PrescriptionDocument,
    rows: PrescriptionDocument[],
  ) {
    const blockers: string[] = [];
    if (p.status !== 'REVOKED') blockers.push('PRESCRIPTION_NOT_REVOKED');
    if (rows.at(-1)?._id.toHexString() !== p._id.toHexString())
      blockers.push('PRESCRIPTION_REPLACEMENT_EXISTS');
    if (!p.doctorId.equals(c.actor.staffId)) blockers.push('PRESCRIPTION_AUTHOR_MISMATCH');
    if (c.visit.status !== 'IN_EXAMINATION') blockers.push('INVALID_VISIT_STATE');
    if (
      r.status !== 'IN_PROGRESS' ||
      r.latestSignedVersionId !== null ||
      r.signedAt !== null ||
      r.signedBy !== null
    )
      blockers.push('INVALID_RECORD_STATE');
    if (r.version >= 2147483647) blockers.push('VERSION_LIMIT_REACHED');
    if (rows.length >= MAX_PRESCRIPTIONS_PER_VISIT)
      blockers.push('PRESCRIPTION_REPLACEMENT_LIMIT_REACHED');
    return blockers;
  }
  async readiness(c: ClinicalContext, id: string): Promise<PrescriptionReplaceReadiness> {
    this.scope(c);
    return this.connection.transaction(async (session) => {
      const r = await this.record(c, session),
        rows = await loadVisitPrescriptions(this.db(), c, r._id.toHexString(), session),
        p = this.source(rows, id);
      const blockers = this.blockers(c, r, p, rows);
      return {
        policyVersion: PRESCRIPTION_REPLACEMENT_POLICY,
        canReplace: !blockers.length,
        blockers,
        sourcePrescriptionId: id,
        sourcePrescriptionStatus: p.status,
        sourcePrescriptionVersion: p.version,
        replacementPrescriptionId:
          rows
            .find((row) => row.replacement?.sourcePrescriptionId.equals(p._id))
            ?._id.toHexString() ?? null,
        recordVersion: r.version,
        visitVersion: c.visit.version,
        chainLength: rows.length,
        maxPrescriptionsPerVisit: MAX_PRESCRIPTIONS_PER_VISIT,
      };
    }, tx);
  }
  private receiptFilter(c: ClinicalContext, x: PrescriptionReplaceCommand) {
    return {
      facilityId: new Types.ObjectId(c.actor.facilityId),
      actorAccountId: new Types.ObjectId(c.actor.accountId),
      idempotencyKey: x.idempotencyKey,
    };
  }
  private hash(c: ClinicalContext, id: string, x: PrescriptionReplaceCommand) {
    return createHash('sha256')
      .update(
        JSON.stringify([
          'shms:prescription-replace-request:v1',
          c.visit.id,
          id,
          x.expectedRecordVersion,
          x.expectedVisitVersion,
          x.expectedPrescriptionVersion,
          canonicalPrescriptionItems(x.items),
          x.reason,
          x.confirmed,
        ]),
      )
      .digest('hex');
  }
  private summary(p: PrescriptionDocument): PrescriptionReplaceSummary {
    const m = p.replacement!;
    return {
      operationId: m.operationId.toHexString(),
      prescriptionId: p._id.toHexString(),
      prescriptionNo: p.prescriptionNo,
      sourcePrescriptionId: m.sourcePrescriptionId.toHexString(),
      sourcePrescriptionVersion: m.sourcePrescriptionVersion,
      sourceRevocationHash: m.sourceRevocationHash,
      statusAtCreate: 'DRAFT',
      prescriptionVersionAtCreate: 0,
      clinicalRecordId: p.clinicalRecordId.toHexString(),
      recordVersion: m.recordVersionAtCreate + 1,
      visitId: p.visitId.toHexString(),
      visitVersionAtCreate: m.visitVersionAtCreate,
      createdAt: p.createdAt.toISOString(),
      createdBy: m.actorStaffId.toHexString(),
      reason: m.reason,
    };
  }
  private async checkedReplay(
    receipt: Receipt,
    c: ClinicalContext,
    id: string,
    x: PrescriptionReplaceCommand,
    session: ClientSession,
  ): Promise<PrescriptionReplaceResult> {
    if (receipt.requestHash !== this.hash(c, id, x))
      throw new ClinicalError('IDEMPOTENCY_CONFLICT', 'Key đã dùng cho yêu cầu thay thế khác');
    try {
      if (
        !(receipt._id instanceof Types.ObjectId) ||
        !receipt.facilityId.equals(c.actor.facilityId) ||
        !receipt.visitId.equals(c.visit.id) ||
        !receipt.patientId.equals(c.visit.patientId) ||
        !receipt.sourcePrescriptionId.equals(id) ||
        !receipt.actorAccountId.equals(c.actor.accountId) ||
        !receipt.actorStaffId.equals(c.actor.staffId) ||
        !(receipt.createdAt instanceof Date)
      )
        throw Error('Scope');
      const rows = await loadVisitPrescriptions(
        this.db(),
        c,
        receipt.recordId.toHexString(),
        session,
      );
      const p = this.source(rows, receipt.prescriptionId.toHexString()),
        m = p.replacement;
      if (
        !m ||
        !m.operationId.equals(receipt._id) ||
        !m.sourcePrescriptionId.equals(id) ||
        !m.actorAccountId.equals(c.actor.accountId) ||
        !m.actorStaffId.equals(c.actor.staffId) ||
        m.sourcePrescriptionVersion !== x.expectedPrescriptionVersion ||
        m.recordVersionAtCreate !== x.expectedRecordVersion ||
        m.visitVersionAtCreate !== x.expectedVisitVersion ||
        m.reason !== x.reason ||
        +p.createdAt !== +receipt.createdAt
      )
        throw Error('Replacement receipt mismatch');
      const summary = this.summary(p);
      if (
        Object.keys(summary).some(
          (k) =>
            receipt.summary[k as keyof PrescriptionReplaceSummary] !==
            summary[k as keyof PrescriptionReplaceSummary],
        )
      )
        throw Error('Summary mismatch');
      // A historical creation receipt, never a claim about the current prescription status.
      return { summary, replayed: true };
    } catch {
      throw new ClinicalError(
        'PRESCRIPTION_DATA_INCONSISTENT',
        'Receipt thay thế không khớp dữ liệu',
      );
    }
  }
  async replay(c: ClinicalContext, id: string, x: PrescriptionReplaceCommand) {
    this.scope(c);
    return this.connection.transaction(async (session) => {
      const prior = await this.db()
        .collection<Receipt>('prescription_replacement_requests')
        .findOne(this.receiptFilter(c, x), { session, maxTimeMS: 2000 });
      return prior ? this.checkedReplay(prior, c, id, x, session) : null;
    }, tx);
  }
  async create(
    c: ClinicalContext,
    id: string,
    x: PrescriptionReplaceCommand,
    drugs: readonly PrescribingDrug[],
    correlationId: string,
  ): Promise<PrescriptionReplaceResult> {
    const filter = this.scope(c),
      d = this.db();
    try {
      return await this.connection.transaction(async (session) => {
        const receipts = d.collection<Receipt>('prescription_replacement_requests'),
          prior = await receipts.findOne(this.receiptFilter(c, x), { session });
        if (prior) return this.checkedReplay(prior, c, id, x, session);
        const r = await this.record(c, session),
          rows = await loadVisitPrescriptions(d, c, r._id.toHexString(), session),
          source = this.source(rows, id);
        if (source.status !== 'REVOKED')
          throw new ClinicalError(
            'PRESCRIPTION_NOT_REVOKED',
            'Phải hủy toa nguồn trước khi lập toa thay thế',
          );
        if (rows.at(-1)?._id.toHexString() !== id)
          throw new ClinicalError(
            'PRESCRIPTION_REPLACEMENT_EXISTS',
            'Toa nguồn đã có toa thay thế; mở toa hiện tại',
          );
        if (
          c.visit.version !== x.expectedVisitVersion ||
          r.version !== x.expectedRecordVersion ||
          source.version !== x.expectedPrescriptionVersion
        )
          throw new ClinicalError('VERSION_CONFLICT', 'Phiếu/lượt/toa nguồn đã thay đổi; tải lại');
        if (rows.length >= MAX_PRESCRIPTIONS_PER_VISIT)
          throw new ClinicalError(
            'PRESCRIPTION_REPLACEMENT_LIMIT_REACHED',
            'Đã đạt giới hạn chuỗi toa của phiên bản này',
          );
        const blockers = this.blockers(c, r, source, rows);
        if (blockers.length)
          throw new ClinicalError(
            'PRESCRIPTION_REPLACEMENT_NOT_ALLOWED',
            'Chỉ lập toa thay thế khi đang khám, phiếu chưa khóa và đúng bác sĩ',
            { missingFields: [], blockers },
          );
        let catalog: Map<string, PrescribingDrug>;
        try {
          catalog = new Map(
            drugs.map((drug) => {
              const v = checkedDrug(drug);
              return [v.id, v];
            }),
          );
          if (catalog.size !== drugs.length) throw Error('Duplicate catalog data');
        } catch {
          throw new ClinicalError('DRUG_CATALOG_UNAVAILABLE', 'Danh mục thuốc không hợp lệ');
        }
        if (!x.items.length)
          throw new ClinicalError('INVALID_INPUT', 'Toa thay thế phải có dòng thuốc');
        const items = x.items.map((input) => {
          const drug = catalog.get(input.drugId);
          if (!drug)
            throw new ClinicalError('DRUG_NOT_AVAILABLE', 'Thuốc không còn trong danh mục');
          const { id: drugId, ...snapshot } = drug;
          return {
            ...input,
            drugId: new Types.ObjectId(drugId),
            dose: Types.Decimal128.fromString(input.dose),
            prescribedQuantity: Types.Decimal128.fromString(input.prescribedQuantity),
            dispensedQuantity: Types.Decimal128.fromString('0'),
            drugSnapshot: snapshot,
            doseUnit: drug.baseUnit,
            unit: drug.baseUnit,
            route: drug.route,
          };
        });
        const now = this.clock();
        if (
          !(now instanceof Date) ||
          !Number.isFinite(+now) ||
          now < r.updatedAt ||
          now < source.updatedAt
        )
          throw new ClinicalError('CLINICAL_UNAVAILABLE', 'Đồng hồ tạo toa không hợp lệ');
        const rxId = new Types.ObjectId(),
          operationId = new Types.ObjectId();
        const next: PrescriptionDocument = {
          _id: rxId,
          ...filter,
          clinicalRecordId: r._id,
          patientId: r.patientId,
          doctorId: new Types.ObjectId(c.actor.staffId),
          prescriptionNo: `RX-${rxId.toHexString().toUpperCase()}`,
          status: 'DRAFT',
          version: 0,
          demoOnly: items.some((i) => i.drugSnapshot.catalogSource === 'DEMO'),
          items,
          createdAt: now,
          updatedAt: now,
          signedAt: null,
          signedBy: null,
          validUntil: null,
          revokedAt: null,
          revokeReason: null,
          replacement: {
            schemaVersion: 1,
            sourcePrescriptionId: source._id,
            sourcePrescriptionVersion: source.version,
            sourceRevocationHash: source.revocation!.contentHash,
            operationId,
            actorAccountId: new Types.ObjectId(c.actor.accountId),
            actorStaffId: new Types.ObjectId(c.actor.staffId),
            recordVersionAtCreate: r.version,
            visitVersionAtCreate: c.visit.version,
            reason: x.reason,
          },
        };
        await prescriptionView(next, c, r._id.toHexString());
        const changed = await d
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
        if (changed.matchedCount !== 1 || changed.modifiedCount !== 1)
          throw new ClinicalError('VERSION_CONFLICT', 'Phiếu vừa thay đổi hoặc đã ký');
        await d.collection<PrescriptionDocument>('prescriptions').insertOne(next, { session });
        const summary = this.summary(next);
        await d
          .collection('audit_events')
          .insertOne(
            {
              _id: new Types.ObjectId(),
              facilityId: r.facilityId,
              actorId: new Types.ObjectId(c.actor.accountId),
              actorRoleSnapshot: 'DOCTOR',
              action: 'PRESCRIPTION_REPLACEMENT_CREATED',
              targetType: 'PRESCRIPTION',
              targetId: rxId.toHexString(),
              outcome: 'SUCCESS',
              reason: x.reason,
              correlationId,
              occurredAt: now,
              createdAt: now,
              metadata: {
                operationId: summary.operationId,
                staffId: c.actor.staffId,
                visitId: c.visit.id,
                sourcePrescriptionId: id,
                sourcePrescriptionVersion: source.version,
                sourceRevocationHash: source.revocation!.contentHash,
                recordVersion: summary.recordVersion,
                prescriptionVersion: 0,
                demoOnly: next.demoOnly,
                policyVersion: PRESCRIPTION_REPLACEMENT_POLICY,
              },
            },
            { session },
          );
        await receipts.insertOne(
          {
            _id: operationId,
            ...this.receiptFilter(c, x),
            visitId: r.visitId,
            patientId: r.patientId,
            recordId: r._id,
            sourcePrescriptionId: source._id,
            prescriptionId: rxId,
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
          const previous = await this.replay(c, id, x);
          if (previous) return previous;
          throw new ClinicalError(
            'CLINICAL_UNAVAILABLE',
            'Chưa đọc được receipt; gửi lại nguyên key/body',
          );
        }
        if (
          (e.keyPattern?.['replacement.sourcePrescriptionId'] === 1 ||
            e.keyPattern?.sourcePrescriptionId === 1) &&
          Object.keys(e.keyPattern).length === 1
        )
          throw new ClinicalError(
            'PRESCRIPTION_REPLACEMENT_EXISTS',
            'Toa nguồn vừa có toa thay thế',
          );
        if (
          e.keyPattern?.facilityId === 1 &&
          e.keyPattern?.visitId === 1 &&
          Object.keys(e.keyPattern).length === 2
        )
          throw new ClinicalError('VERSION_CONFLICT', 'Lượt khám vừa có toa hiện tại; tải lại');
      }
      throw e;
    }
  }
}
