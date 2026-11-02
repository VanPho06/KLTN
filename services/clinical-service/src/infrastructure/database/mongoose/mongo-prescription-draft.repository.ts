import { createHash } from 'node:crypto';
import { Types, mongo, type Connection, type ClientSession } from 'mongoose';
import { canEditDraft } from '../../../domain/clinical-record.js';
import { canonicalPrescriptionItems } from '../../../domain/prescription-draft.js';
import type { ClinicalContext } from '../../../application/ports/clinical-context.port.js';
import type { PrescribingDrug } from '../../../application/ports/prescribing-drug-catalog.port.js';
import type {
  PrescriptionDraftRepository,
  SavePrescriptionDraftCommand,
  PrescriptionDraftSummary,
  PrescriptionDraftResult,
  PrescriptionDraftHistoryQuery,
  PrescriptionDraftHistoryItem,
} from '../../../application/ports/prescription-draft.repository.js';
import { ClinicalError } from '../../../application/errors/clinical.error.js';
import {
  ClinicalRecordModel,
  type ClinicalRecordDocument,
} from './models/clinical-record.model.js';
import type { PrescriptionDocument } from './models/prescription.model.js';
import { loadVisitPrescription } from './prescription-signature-data.js';
import { prescriptionView, checkedDrug } from './prescription-draft-data.js';
interface Receipt {
  _id: Types.ObjectId;
  facilityId: Types.ObjectId;
  actorAccountId: Types.ObjectId;
  actorStaffId: Types.ObjectId;
  recordId: Types.ObjectId;
  visitId: Types.ObjectId;
  patientId: Types.ObjectId;
  idempotencyKey: string;
  requestHash: string;
  recordVersion: number;
  beforeVersion: number | null;
  reason: string;
  createdAt: Date;
  summary: PrescriptionDraftSummary;
}
const tx = {
  readPreference: 'primary',
  readConcern: { level: 'snapshot' },
  writeConcern: { w: 'majority' },
  maxCommitTimeMS: 5000,
} as const;
export class MongoPrescriptionDraftRepository implements PrescriptionDraftRepository {
  constructor(
    private readonly connection: Connection,
    private readonly clock: () => Date = () => new Date(),
  ) {}
  private db() {
    const db = this.connection.db;
    if (!db || db.databaseName !== 'shms_clinical')
      throw new ClinicalError('CLINICAL_UNAVAILABLE', 'Storage S3 chưa sẵn sàng');
    return db;
  }
  private scope(c: ClinicalContext) {
    if (c.actor.facilityId !== c.visit.facilityId || c.actor.staffId !== c.visit.doctorId)
      throw new ClinicalError('VISIT_NOT_FOUND', 'Không tìm thấy lượt khám được phân công');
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
    if (!r) throw new ClinicalError('RECORD_NOT_FOUND', 'Cần mở phiếu khám trước khi soạn toa');
    try {
      if (
        !(r._id instanceof Types.ObjectId) ||
        !(r.patientId instanceof Types.ObjectId) ||
        !r.patientId.equals(c.visit.patientId) ||
        !Number.isSafeInteger(r.version)
      )
        throw Error('scope');
      await new ClinicalRecordModel(r).validate();
    } catch {
      throw new ClinicalError('RECORD_DATA_INCONSISTENT', 'Phiếu khám không hợp lệ');
    }
    return r;
  }
  private hash(c: ClinicalContext, x: SavePrescriptionDraftCommand) {
    return createHash('sha256')
      .update(
        JSON.stringify([
          'shms:prescription-draft:v1',
          c.visit.id,
          x.expectedRecordVersion,
          x.expectedVisitVersion,
          x.expectedPrescriptionVersion,
          canonicalPrescriptionItems(x.items),
          x.reason,
        ]),
      )
      .digest('hex');
  }
  private receiptFilter(c: ClinicalContext, x: SavePrescriptionDraftCommand) {
    return {
      facilityId: new Types.ObjectId(c.actor.facilityId),
      actorAccountId: new Types.ObjectId(c.actor.accountId),
      idempotencyKey: x.idempotencyKey,
    };
  }
  private async checkedReceipt(r: Receipt, c: ClinicalContext) {
    try {
      const s = r.summary,
        p = s.prescription;
      if (
        !(r._id instanceof Types.ObjectId) ||
        !r.facilityId.equals(c.actor.facilityId) ||
        !r.visitId.equals(c.visit.id) ||
        !r.patientId.equals(c.visit.patientId) ||
        !(r.actorAccountId instanceof Types.ObjectId) ||
        !(r.actorStaffId instanceof Types.ObjectId) ||
        !r.recordId.equals(p.clinicalRecordId) ||
        s.operationId !== r._id.toHexString() ||
        p.facilityId !== c.actor.facilityId ||
        p.visitId !== c.visit.id ||
        p.patientId !== c.visit.patientId ||
        p.status !== 'DRAFT' ||
        !Number.isSafeInteger(s.recordVersion) ||
        s.recordVersion < 1 ||
        s.recordVersion !== r.recordVersion ||
        !Number.isSafeInteger(p.version) ||
        p.version < 0 ||
        p.version > 2147483647 ||
        s.recordVersion > 2147483647 ||
        !Number.isSafeInteger(s.visitVersionAtSave) ||
        s.visitVersionAtSave < 0 ||
        s.visitVersionAtSave > 2147483647 ||
        (r.beforeVersion !== null &&
          (!Number.isSafeInteger(r.beforeVersion) || r.beforeVersion < 0)) ||
        s.created !== (r.beforeVersion === null) ||
        p.doctorId !== r.actorStaffId.toHexString() ||
        (r.beforeVersion === null ? p.version !== 0 : p.version !== r.beforeVersion + 1) ||
        !(r.createdAt instanceof Date) ||
        !Number.isFinite(r.createdAt.getTime()) ||
        typeof r.reason !== 'string' ||
        !r.reason.trim() ||
        r.reason.length > 1000
      )
        throw Error('receipt');
      // Receipt contains the response at save time, not the current editable draft.
      const { replacement: replacementDto, ...base } = p;
      const raw: PrescriptionDocument = {
        ...base,
        _id: new Types.ObjectId(p.id),
        facilityId: r.facilityId,
        visitId: r.visitId,
        patientId: r.patientId,
        clinicalRecordId: r.recordId,
        doctorId: r.actorStaffId,
        createdAt: new Date(p.createdAt),
        updatedAt: new Date(p.updatedAt),
        ...(replacementDto
          ? {
              replacement: {
                ...replacementDto,
                sourcePrescriptionId: new Types.ObjectId(replacementDto.sourcePrescriptionId),
                operationId: new Types.ObjectId(replacementDto.operationId),
                actorAccountId: new Types.ObjectId(replacementDto.actorAccountId),
                actorStaffId: new Types.ObjectId(replacementDto.actorStaffId),
              },
            }
          : {}),
        items: p.items.map((item) => ({
          ...item,
          drugId: new Types.ObjectId(item.drugId),
          dose: Types.Decimal128.fromString(item.dose),
          prescribedQuantity: Types.Decimal128.fromString(item.prescribedQuantity),
          dispensedQuantity: Types.Decimal128.fromString(item.dispensedQuantity),
        })),
      };
      // `id` belongs to the DTO, not the Mongoose document.
      delete (raw as PrescriptionDocument & { id?: string }).id;
      if (raw.updatedAt.getTime() !== r.createdAt.getTime()) throw Error('Receipt time mismatch');
      const prescription = await prescriptionView(raw, c, r.recordId.toHexString());
      return {
        operationId: s.operationId,
        recordVersion: s.recordVersion,
        visitVersionAtSave: s.visitVersionAtSave,
        prescription,
        created: s.created,
      };
    } catch {
      throw new ClinicalError('PRESCRIPTION_DATA_INCONSISTENT', 'Receipt toa nháp không hợp lệ');
    }
  }
  private async replayReceipt(
    r: Receipt,
    c: ClinicalContext,
    x: SavePrescriptionDraftCommand,
  ): Promise<PrescriptionDraftResult> {
    if (r.requestHash !== this.hash(c, x))
      throw new ClinicalError('IDEMPOTENCY_CONFLICT', 'Key đã dùng cho nội dung khác');
    if (!r.actorAccountId.equals(c.actor.accountId))
      throw new ClinicalError('PRESCRIPTION_DATA_INCONSISTENT', 'Receipt sai account');
    return { summary: await this.checkedReceipt(r, c), replayed: true };
  }
  async replay(c: ClinicalContext, x: SavePrescriptionDraftCommand) {
    this.scope(c);
    const r = await this.db()
      .collection<Receipt>('prescription_draft_requests')
      .findOne(this.receiptFilter(c, x), { maxTimeMS: 2000 });
    return r ? this.replayReceipt(r, c, x) : null;
  }
  async read(c: ClinicalContext) {
    this.scope(c);
    return this.connection.transaction(async (session) => {
      const r = await this.record(c, session),
        current = await loadVisitPrescription(this.db(), c, r._id.toHexString(), session),
        p = current?.status === 'DRAFT' ? current : null;
      return {
        signedPrescriptionId: current?.status === 'SIGNED' ? current._id.toHexString() : null,
        revokedPrescriptionId: current?.status === 'REVOKED' ? current._id.toHexString() : null,
        recordVersion: r.version,
        visitVersion: c.visit.version,
        prescription: p ? await prescriptionView(p, c, r._id.toHexString()) : null,
        canEdit:
          (!current || current.status === 'DRAFT') &&
          canEditDraft(r.status) &&
          c.visit.status === 'IN_EXAMINATION' &&
          (!p || p.doctorId.equals(c.actor.staffId)),
      };
    }, tx);
  }
  async save(
    c: ClinicalContext,
    x: SavePrescriptionDraftCommand,
    drugs: readonly PrescribingDrug[],
    correlationId: string,
  ) {
    const d = this.db(),
      filter = this.scope(c),
      receiptFilter = this.receiptFilter(c, x);
    try {
      return await this.connection.transaction(async (session) => {
        const receipts = d.collection<Receipt>('prescription_draft_requests'),
          prior = await receipts.findOne(receiptFilter, { session });
        if (prior) return this.replayReceipt(prior, c, x);
        if (c.visit.status !== 'IN_EXAMINATION')
          throw new ClinicalError('INVALID_VISIT_STATE', 'Chỉ soạn toa khi đang khám');
        if (c.visit.version !== x.expectedVisitVersion)
          throw new ClinicalError('VERSION_CONFLICT', 'Lượt khám đã thay đổi');
        const r = await this.record(c, session);
        if (!canEditDraft(r.status))
          throw new ClinicalError('INVALID_RECORD_STATE', 'Phiếu đã ký; không sửa toa nháp');
        if (r.version !== x.expectedRecordVersion)
          throw new ClinicalError('VERSION_CONFLICT', 'Phiếu đã thay đổi; tải lại và đối chiếu');
        const current = await loadVisitPrescription(d, c, r._id.toHexString(), session);
        if (current && current.status !== 'DRAFT')
          throw new ClinicalError(
            current.status === 'REVOKED'
              ? 'PRESCRIPTION_ALREADY_REVOKED'
              : 'PRESCRIPTION_ALREADY_SIGNED',
            'Toa đã ký/hủy; nếu cần thay thế hãy dùng endpoint replacements',
          );
        const old = current;
        if ((old?.version ?? null) !== x.expectedPrescriptionVersion)
          throw new ClinicalError('VERSION_CONFLICT', 'Toa nháp đã thay đổi; tải lại và đối chiếu');
        if (old && !old.doctorId.equals(c.actor.staffId))
          throw new ClinicalError(
            'PRESCRIPTION_AUTHOR_MISMATCH',
            'Toa nháp thuộc bác sĩ khác; cần xử lý bàn giao, không tự đổi người kê',
          );
        if (r.version >= 2147483647 || (old?.version ?? 0) >= 2147483647)
          throw new ClinicalError('VERSION_LIMIT_REACHED', 'Đã đạt giới hạn version');
        let catalog: Map<string, PrescribingDrug>;
        try {
          catalog = new Map(
            drugs.map((drug) => {
              const v = checkedDrug(drug);
              return [v.id, v];
            }),
          );
          if (catalog.size !== drugs.length) throw Error('duplicates');
        } catch {
          throw new ClinicalError('DRUG_CATALOG_UNAVAILABLE', 'Phản hồi danh mục không hợp lệ');
        }
        const items = x.items.map((input) => {
          const drug = catalog.get(input.drugId);
          if (!drug)
            throw new ClinicalError(
              'DRUG_NOT_AVAILABLE',
              'Thuốc không tồn tại/không hoạt động trong danh mục cơ sở',
            );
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
        const now = this.clock(),
          rxId = old?._id ?? new Types.ObjectId();
        const next: PrescriptionDocument = {
          ...(old?.replacement ? { replacement: old.replacement } : {}),
          _id: rxId,
          ...filter,
          clinicalRecordId: r._id,
          patientId: r.patientId,
          doctorId: new Types.ObjectId(c.actor.staffId),
          prescriptionNo: old?.prescriptionNo ?? `RX-${rxId.toHexString().toUpperCase()}`,
          status: 'DRAFT',
          version: old ? old.version + 1 : 0,
          demoOnly: items.length
            ? items.some((i) => i.drugSnapshot.catalogSource === 'DEMO')
            : (old?.demoOnly ?? false),
          items,
          createdAt: old?.createdAt ?? now,
          updatedAt: now,
          signedAt: null,
          signedBy: null,
          validUntil: null,
          revokedAt: null,
          revokeReason: null,
        };
        if (!(now instanceof Date) || !Number.isFinite(now.getTime()) || now < r.updatedAt)
          throw new ClinicalError(
            'CLINICAL_UNAVAILABLE',
            'Đồng hồ lưu toa không hợp lệ; thử lại sau',
          );
        const view = await prescriptionView(next, c, r._id.toHexString());
        if (
          old &&
          JSON.stringify((await prescriptionView(old, c, r._id.toHexString())).items) ===
            JSON.stringify(view.items)
        )
          throw new ClinicalError('PRESCRIPTION_NO_CHANGE', 'Toa nháp không thay đổi');
        // The shared record version makes draft edits compete with signing the same record.
        const fence = await d.collection<ClinicalRecordDocument>('clinical_records').updateOne(
          {
            ...filter,
            _id: r._id,
            patientId: r.patientId,
            version: x.expectedRecordVersion,
            status: r.status,
            latestSignedVersionId: null,
            signedAt: null,
            signedBy: null,
          },
          { $inc: { version: 1 }, $set: { status: 'IN_PROGRESS', updatedAt: now } },
          { session },
        );
        if (fence.matchedCount !== 1 || fence.modifiedCount !== 1)
          throw new ClinicalError('VERSION_CONFLICT', 'Phiếu vừa được sửa hoặc ký');
        if (old) {
          const updated = await d.collection<PrescriptionDocument>('prescriptions').updateOne(
            {
              _id: rxId,
              ...filter,
              clinicalRecordId: r._id,
              patientId: r.patientId,
              status: 'DRAFT',
              version: old.version,
              doctorId: old.doctorId,
            },
            { $set: { items, demoOnly: next.demoOnly, updatedAt: now }, $inc: { version: 1 } },
            { session },
          );
          if (updated.matchedCount !== 1 || updated.modifiedCount !== 1)
            throw new ClinicalError('VERSION_CONFLICT', 'Toa nháp vừa thay đổi');
        } else
          await d.collection<PrescriptionDocument>('prescriptions').insertOne(next, { session });
        const op = new Types.ObjectId(),
          summary: PrescriptionDraftSummary = {
            operationId: op.toHexString(),
            recordVersion: r.version + 1,
            visitVersionAtSave: c.visit.version,
            prescription: view,
            created: !old,
          };
        await d.collection('audit_events').insertOne(
          {
            _id: new Types.ObjectId(),
            facilityId: filter.facilityId,
            actorId: receiptFilter.actorAccountId,
            actorRoleSnapshot: 'DOCTOR',
            action: 'PRESCRIPTION_DRAFT_SAVED',
            targetType: 'PRESCRIPTION',
            targetId: rxId.toHexString(),
            outcome: 'SUCCESS',
            reason: x.reason,
            correlationId,
            occurredAt: now,
            createdAt: now,
            metadata: {
              operationId: summary.operationId,
              visitId: c.visit.id,
              staffId: c.actor.staffId,
              beforeVersion: old?.version ?? null,
              afterVersion: next.version,
              recordVersion: summary.recordVersion,
              itemCount: items.length,
              demoOnly: next.demoOnly,
            },
          },
          { session },
        );
        // Store receipt and audit in the same transaction as the draft. No partial save.
        await receipts.insertOne(
          {
            _id: op,
            ...receiptFilter,
            actorStaffId: new Types.ObjectId(c.actor.staffId),
            recordId: r._id,
            visitId: r.visitId,
            patientId: r.patientId,
            requestHash: this.hash(c, x),
            recordVersion: summary.recordVersion,
            beforeVersion: old?.version ?? null,
            reason: x.reason,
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
          const prior = await this.replay(c, x);
          if (prior) return prior;
          throw new ClinicalError(
            'CLINICAL_UNAVAILABLE',
            'Chưa đọc được kết quả; gửi lại cùng key/body',
          );
        }
        if (
          e.keyPattern?.facilityId === 1 &&
          e.keyPattern?.visitId === 1 &&
          Object.keys(e.keyPattern).length === 2
        )
          throw new ClinicalError('VERSION_CONFLICT', 'Lượt khám vừa có toa nháp; tải lại');
      }
      throw e;
    }
  }
  async history(c: ClinicalContext, q: PrescriptionDraftHistoryQuery) {
    const filter = this.scope(c);
    return this.connection.transaction(async (session) => {
      const r = await this.record(c, session),
        rows = await this.db()
          .collection<Receipt>('prescription_draft_requests')
          .find(
            { ...filter, recordId: r._id, patientId: r.patientId },
            { session, maxTimeMS: 2000 },
          )
          .sort({ recordVersion: -1 })
          .skip((q.page - 1) * q.limit)
          .limit(q.limit + 1)
          .toArray();
      const items: PrescriptionDraftHistoryItem[] = [];
      for (const row of rows.slice(0, q.limit)) {
        const s = await this.checkedReceipt(row, c);
        items.push({
          operationId: s.operationId,
          prescriptionId: s.prescription.id,
          beforeVersion: row.beforeVersion,
          afterVersion: s.prescription.version,
          recordVersion: s.recordVersion,
          itemCount: s.prescription.items.length,
          reason: row.reason,
          actorAccountId: row.actorAccountId.toHexString(),
          actorStaffId: row.actorStaffId.toHexString(),
          occurredAt: row.createdAt.toISOString(),
        });
      }
      return { items, hasMore: rows.length > q.limit };
    }, tx);
  }
}
