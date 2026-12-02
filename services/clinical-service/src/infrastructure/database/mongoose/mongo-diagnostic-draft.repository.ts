import { createHash } from 'node:crypto';
import { assertRoomWorkflowWritable } from './clinical-room-workflow-guard.js';
import { Types, mongo, type Connection, type ClientSession } from 'mongoose';
import type { ClinicalContext } from '../../../application/ports/clinical-context.port.js';
import type { DiagnosticService } from '../../../application/ports/diagnostic-catalog.port.js';
import type {
  DiagnosticDraftRepository,
  DiagnosticDraftSummary,
  DiagnosticDraftResult,
  SaveDiagnosticDraftCommand,
  DiagnosticDraftHistoryItem,
} from '../../../application/ports/diagnostic-draft.repository.js';
import { ClinicalError } from '../../../application/errors/clinical.error.js';
import { canEditDraft } from '../../../domain/clinical-record.js';
import { canonicalDiagnosticItems } from '../../../domain/diagnostic-order-draft.js';
import {
  ClinicalRecordModel,
  type ClinicalRecordDocument,
} from './models/clinical-record.model.js';
import type { DiagnosticDraftDocument } from './models/diagnostic-order-draft.model.js';
import {
  checkedDiagnosticService,
  diagnosticDraftView,
  loadDiagnosticDraft,
} from './diagnostic-draft-data.js';
interface Receipt {
  _id: Types.ObjectId;
  facilityId: Types.ObjectId;
  visitId: Types.ObjectId;
  patientId: Types.ObjectId;
  recordId: Types.ObjectId;
  actorAccountId: Types.ObjectId;
  actorStaffId: Types.ObjectId;
  idempotencyKey: string;
  requestHash: string;
  recordVersion: number;
  beforeVersion: number | null;
  reason: string;
  createdAt: Date;
  summary: DiagnosticDraftSummary;
}
const tx = {
  readPreference: 'primary',
  readConcern: { level: 'snapshot' },
  writeConcern: { w: 'majority' },
  maxCommitTimeMS: 5000,
} as const;
export class MongoDiagnosticDraftRepository implements DiagnosticDraftRepository {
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
    if (!r)
      throw new ClinicalError('RECORD_NOT_FOUND', 'Cần mở phiếu khám trước khi soạn chỉ định');
    try {
      if (
        !(r._id instanceof Types.ObjectId) ||
        !(r.patientId instanceof Types.ObjectId) ||
        !r.patientId.equals(c.visit.patientId) ||
        !Number.isSafeInteger(r.version) ||
        r.version < 0 ||
        r.version > 2147483647
      )
        throw Error('Invalid record');
      await new ClinicalRecordModel(r).validate();
    } catch {
      throw new ClinicalError('RECORD_DATA_INCONSISTENT', 'Phiếu khám không hợp lệ');
    }
    return r;
  }
  private hash(c: ClinicalContext, x: SaveDiagnosticDraftCommand) {
    return createHash('sha256')
      .update(
        JSON.stringify([
          'shms:diagnostic-draft:v1',
          c.visit.id,
          x.expectedRecordVersion,
          x.expectedVisitVersion,
          x.expectedDraftVersion,
          canonicalDiagnosticItems(x.items),
          x.reason,
        ]),
      )
      .digest('hex');
  }
  private receiptFilter(c: ClinicalContext, x: SaveDiagnosticDraftCommand) {
    return {
      facilityId: new Types.ObjectId(c.actor.facilityId),
      actorAccountId: new Types.ObjectId(c.actor.accountId),
      idempotencyKey: x.idempotencyKey,
    };
  }
  private async checkedReceipt(
    r: Receipt,
    c: ClinicalContext,
  ): Promise<DiagnosticDraftSummary> {
    try {
      for (const v of [
        r._id,
        r.facilityId,
        r.visitId,
        r.patientId,
        r.recordId,
        r.actorAccountId,
        r.actorStaffId,
      ])
        if (!(v instanceof Types.ObjectId)) throw Error('Invalid ID');
      const s = r.summary,
        p = s.draftAtSave;
      if (
        !r.facilityId.equals(c.actor.facilityId) ||
        !r.visitId.equals(c.visit.id) ||
        !r.patientId.equals(c.visit.patientId) ||
        !r.recordId.equals(p.clinicalRecordId) ||
        s.operationId !== r._id.toHexString() ||
        p.facilityId !== c.actor.facilityId ||
        p.visitId !== c.visit.id ||
        p.patientId !== c.visit.patientId ||
        p.doctorId !== r.actorStaffId.toHexString() ||
        !Number.isSafeInteger(s.recordVersion) ||
        s.recordVersion < 1 ||
        s.recordVersion > 2147483647 ||
        s.recordVersion !== r.recordVersion ||
        !Number.isSafeInteger(s.visitVersionAtSave) ||
        s.visitVersionAtSave < 0 ||
        s.visitVersionAtSave > 2147483647 ||
        (r.beforeVersion !== null &&
          (!Number.isSafeInteger(r.beforeVersion) ||
            r.beforeVersion < 0 ||
            r.beforeVersion >= 2147483647)) ||
        s.created !== (r.beforeVersion === null) ||
        (r.beforeVersion === null ? p.version !== 0 : p.version !== r.beforeVersion + 1) ||
        typeof r.reason !== 'string' ||
        !r.reason.trim() ||
        r.reason.length > 1000 ||
        /[\u0000-\u001f\u007f]/.test(r.reason) ||
        !(r.createdAt instanceof Date) ||
        !Number.isFinite(r.createdAt.getTime()) ||
        typeof p.id !== 'string' ||
        !/^[a-f0-9]{24}$/.test(p.id)
      )
        throw Error('Invalid receipt');
      const raw: DiagnosticDraftDocument = {
        _id: new Types.ObjectId(p.id),
        facilityId: r.facilityId,
        visitId: r.visitId,
        patientId: r.patientId,
        clinicalRecordId: r.recordId,
        doctorId: r.actorStaffId,
        status: p.status,
        version: p.version,
        items: p.items.map((i) => ({ ...i, serviceId: new Types.ObjectId(i.serviceId) })),
        createdAt: new Date(p.createdAt),
        updatedAt: new Date(p.updatedAt),
      };
      if (raw.updatedAt.getTime() !== r.createdAt.getTime()) throw Error('Receipt timestamp');
      return {
        operationId: s.operationId,
        recordVersion: s.recordVersion,
        visitVersionAtSave: s.visitVersionAtSave,
        created: s.created,
        draftAtSave: await diagnosticDraftView(raw, c, r.recordId.toHexString()),
      };
    } catch {
      throw new ClinicalError(
        'DIAGNOSTIC_DATA_INCONSISTENT',
        'Lịch sử lưu chỉ định không hợp lệ',
      );
    }
  }
  private async replayReceipt(
    r: Receipt,
    c: ClinicalContext,
    x: SaveDiagnosticDraftCommand,
  ): Promise<DiagnosticDraftResult> {
    if (r.requestHash !== this.hash(c, x))
      throw new ClinicalError('IDEMPOTENCY_CONFLICT', 'Key đã dùng cho nội dung khác');
    if (
      !(r.actorAccountId instanceof Types.ObjectId) ||
      !r.actorAccountId.equals(c.actor.accountId) ||
      !(r.actorStaffId instanceof Types.ObjectId) ||
      !r.actorStaffId.equals(c.actor.staffId)
    )
      throw new ClinicalError('DIAGNOSTIC_DATA_INCONSISTENT', 'Receipt sai người thực hiện');
    return { summary: await this.checkedReceipt(r, c), replayed: true };
  }
  async replay(c: ClinicalContext, x: SaveDiagnosticDraftCommand) {
    this.scope(c);
    const r = await this.db()
      .collection<Receipt>('diagnostic_order_draft_requests')
      .findOne(this.receiptFilter(c, x), { maxTimeMS: 2000 });
    return r ? this.replayReceipt(r, c, x) : null;
  }
  async read(c: ClinicalContext) {
    this.scope(c);
    return this.connection.transaction(async (session) => {
      const r = await this.record(c, session),
        p = await loadDiagnosticDraft(this.db(), c, r._id.toHexString(), session);
      return {
        recordVersion: r.version,
        visitVersion: c.visit.version,
        draft: p ? await diagnosticDraftView(p, c, r._id.toHexString()) : null,
        canEdit:
          canEditDraft(r.status) &&
          !r.latestSignedVersionId &&
          !r.signedAt &&
          !r.signedBy &&
          c.visit.status === 'IN_EXAMINATION' &&
          (!p || p.doctorId.equals(c.actor.staffId)),
      };
    }, tx);
  }
  async save(
    c: ClinicalContext,
    x: SaveDiagnosticDraftCommand,
    services: readonly DiagnosticService[],
    correlationId: string,
  ) {
    const d = this.db(),
      filter = this.scope(c),
      receiptFilter = this.receiptFilter(c, x);
    try {
      return await this.connection.transaction(async (session) => {
        const receipts = d.collection<Receipt>('diagnostic_order_draft_requests'),
          previous = await receipts.findOne(receiptFilter, { session });
        if (previous) return this.replayReceipt(previous, c, x);
        if (c.visit.status !== 'IN_EXAMINATION')
          throw new ClinicalError('INVALID_VISIT_STATE', 'Chỉ soạn chỉ định khi đang khám');
        if (c.visit.version !== x.expectedVisitVersion)
          throw new ClinicalError('VERSION_CONFLICT', 'Lượt khám đã thay đổi');
        const r = await this.record(c, session);
        assertRoomWorkflowWritable(r,c);
        if (!canEditDraft(r.status) || r.latestSignedVersionId || r.signedAt || r.signedBy)
          throw new ClinicalError(
            'INVALID_RECORD_STATE',
            'Phiếu đã ký; không sửa chỉ định nháp',
          );
        if (r.version !== x.expectedRecordVersion)
          throw new ClinicalError(
            'VERSION_CONFLICT',
            'Phiếu đã thay đổi; tải lại và đối chiếu',
          );
        const old = await loadDiagnosticDraft(d, c, r._id.toHexString(), session);
        if ((old?.version ?? null) !== x.expectedDraftVersion)
          throw new ClinicalError('VERSION_CONFLICT', 'Chỉ định nháp đã thay đổi');
        if (old && !old.doctorId.equals(c.actor.staffId))
          throw new ClinicalError(
            'DIAGNOSTIC_AUTHOR_MISMATCH',
            'Chỉ định nháp thuộc bác sĩ khác; cần bàn giao',
          );
        if (!old && !x.items.length)
          throw new ClinicalError('INVALID_INPUT', 'Bản nháp mới cần ít nhất một dịch vụ');
        if (r.version >= 2147483647 || (old?.version ?? 0) >= 2147483647)
          throw new ClinicalError('VERSION_LIMIT_REACHED', 'Đã đạt giới hạn version');
        let catalog: Map<string, DiagnosticService>;
        try {
          catalog = new Map(
            services.map((s) => {
              const v = checkedDiagnosticService(s, c.actor.facilityId);
              return [v.id, v];
            }),
          );
          if (
            catalog.size !== services.length ||
            services.some((s) => !x.items.some((i) => i.serviceId === s.id))
          )
            throw Error('Invalid catalogue');
        } catch {
          throw new ClinicalError(
            'DIAGNOSTIC_CATALOG_UNAVAILABLE',
            'Phản hồi danh mục CLS không hợp lệ',
          );
        }
        const items: DiagnosticDraftDocument['items'] = x.items.map((i) => {
          const s = catalog.get(i.serviceId);
          if (!s)
            throw new ClinicalError(
              'DIAGNOSTIC_SERVICE_UNAVAILABLE',
              'Dịch vụ không còn hoạt động hoặc không thuộc cơ sở',
            );
          if (s.version !== i.expectedCatalogVersion)
            throw new ClinicalError(
              'DIAGNOSTIC_CATALOG_CHANGED',
              'Danh mục dịch vụ đã thay đổi; tải lại và chọn lại',
            );
          const prior = old?.items.find((o) => o.itemId === i.itemId);
          if (prior && !prior.serviceId.equals(i.serviceId))
            throw new ClinicalError('INVALID_INPUT', 'Đổi dịch vụ phải tạo itemId mới');
          return {
            itemId: i.itemId,
            serviceId: new Types.ObjectId(s.id),
            priority: i.priority,
            clinicalIndication: i.clinicalIndication,
            serviceSnapshot: {
              serviceCode: s.serviceCode,
              name: s.name,
              serviceType: s.serviceType,
              version: s.version,
              source: 'S2',
            },
          };
        });
        const now = this.clock();
        if (
          !(now instanceof Date) ||
          !Number.isFinite(now.getTime()) ||
          now < r.updatedAt ||
          (old && now < old.updatedAt)
        )
          throw new ClinicalError('CLINICAL_UNAVAILABLE', 'Đồng hồ lưu chỉ định không hợp lệ');
        const draftId = old?._id ?? new Types.ObjectId();
        const next: DiagnosticDraftDocument = {
          _id: draftId,
          ...filter,
          clinicalRecordId: r._id,
          patientId: r.patientId,
          doctorId: new Types.ObjectId(c.actor.staffId),
          status: 'DRAFT',
          version: old ? old.version + 1 : 0,
          items,
          createdAt: old?.createdAt ?? now,
          updatedAt: now,
        };
        const view = await diagnosticDraftView(next, c, r._id.toHexString());
        if (
          old &&
          JSON.stringify((await diagnosticDraftView(old, c, r._id.toHexString())).items) ===
            JSON.stringify(view.items)
        )
          throw new ClinicalError('DIAGNOSTIC_NO_CHANGE', 'Bản nháp không thay đổi');
        // Coordinate with clinical signing through the SAME record document; no HTTP inside transaction.
        const fence = await d
          .collection<ClinicalRecordDocument>('clinical_records')
          .updateOne(
            {
              ...filter,
              _id: r._id,
              patientId: r.patientId,
              version: r.version,
              status: r.status,
              latestSignedVersionId: null,
              signedAt: null,
              signedBy: null,
            },
            { $inc: { version: 1 }, $set: { updatedAt: now } },
            { session },
          );
        if (fence.matchedCount !== 1 || fence.modifiedCount !== 1)
          throw new ClinicalError('VERSION_CONFLICT', 'Phiếu vừa được sửa hoặc ký');
        if (old) {
          const updated = await d
            .collection<DiagnosticDraftDocument>('diagnostic_order_drafts')
            .updateOne(
              {
                _id: draftId,
                ...filter,
                patientId: r.patientId,
                clinicalRecordId: r._id,
                doctorId: old.doctorId,
                status: 'DRAFT',
                version: old.version,
              },
              { $set: { items, updatedAt: now }, $inc: { version: 1 } },
              { session },
            );
          if (updated.matchedCount !== 1 || updated.modifiedCount !== 1)
            throw new ClinicalError('VERSION_CONFLICT', 'Chỉ định vừa thay đổi');
        } else
          await d
            .collection<DiagnosticDraftDocument>('diagnostic_order_drafts')
            .insertOne(next, { session });
        const op = new Types.ObjectId(),
          summary: DiagnosticDraftSummary = {
            operationId: op.toHexString(),
            recordVersion: r.version + 1,
            visitVersionAtSave: c.visit.version,
            draftAtSave: view,
            created: !old,
          };
        await d
          .collection('audit_events')
          .insertOne(
            {
              _id: new Types.ObjectId(),
              facilityId: filter.facilityId,
              actorId: receiptFilter.actorAccountId,
              actorRoleSnapshot: 'DOCTOR',
              action: 'DIAGNOSTIC_DRAFT_SAVED',
              targetType: 'DIAGNOSTIC_ORDER_DRAFT',
              targetId: draftId.toHexString(),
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
              },
            },
            { session },
          );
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
          const p = await this.replay(c, x);
          if (p) return p;
          throw new ClinicalError(
            'CLINICAL_UNAVAILABLE',
            'Chưa đọc được kết quả; gửi lại cùng key/body',
          );
        }
        if (e.keyPattern?.facilityId === 1 && e.keyPattern?.visitId === 1)
          throw new ClinicalError(
            'VERSION_CONFLICT',
            'Lượt khám vừa có bản nháp hoặc lần lưu mới; tải lại',
          );
      }
      throw e;
    }
  }
  async history(c: ClinicalContext, q: { page: number; limit: number }) {
    const filter = this.scope(c);
    return this.connection.transaction(async (session) => {
      const r = await this.record(c, session),
        rows = await this.db()
          .collection<Receipt>('diagnostic_order_draft_requests')
          .find(
            { ...filter, recordId: r._id, patientId: r.patientId },
            { session, maxTimeMS: 2000 },
          )
          .sort({ recordVersion: -1 })
          .skip((q.page - 1) * q.limit)
          .limit(q.limit + 1)
          .toArray();
      const items: DiagnosticDraftHistoryItem[] = [];
      for (const row of rows.slice(0, q.limit)) {
        const s = await this.checkedReceipt(row, c);
        items.push({
          operationId: s.operationId,
          draftId: s.draftAtSave.id,
          beforeVersion: row.beforeVersion,
          afterVersion: s.draftAtSave.version,
          recordVersion: s.recordVersion,
          itemCount: s.draftAtSave.items.length,
          reason: row.reason,
          actorStaffId: row.actorStaffId.toHexString(),
          occurredAt: row.createdAt.toISOString(),
        });
      }
      return { items, hasMore: rows.length > q.limit };
    }, tx);
  }
}
// SHMS Clinical Pause Resume patch: v1
