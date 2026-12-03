import { cancelDiagnosticItem } from './diagnostic-cancellation.js';
import { assertRoomWorkflowWritable } from './clinical-room-workflow-guard.js';
import { createHash, randomUUID } from 'node:crypto';
import { Types, mongo, type Connection, type ClientSession } from 'mongoose';
import {
  parseDiagnosticSnapshot,
  diagnosticContentHash,
  parseDiagnosticEvent,
  DIAGNOSTIC_EVENT_TYPE,
} from '@shms/diagnostic-events';
import type { ClinicalContext } from '../../../application/ports/clinical-context.port.js';
import type { DiagnosticService } from '../../../application/ports/diagnostic-catalog.port.js';
import type {
  DiagnosticIssueRepository,
  IssueDiagnosticCommand,
  DiagnosticIssueSummary,
  DiagnosticDeliveryView,
} from '../../../application/ports/diagnostic-issue.repository.js';
import { ClinicalError } from '../../../application/errors/clinical.error.js';
import { canEditDraft } from '../../../domain/clinical-record.js';
import {
  ClinicalRecordModel,
  type ClinicalRecordDocument,
} from './models/clinical-record.model.js';
import type { DiagnosticDraftDocument } from './models/diagnostic-order-draft.model.js';
import type { DiagnosticOrderDocument } from './models/diagnostic-order.model.js';
import {
  diagnosticDraftView,
  loadDiagnosticDraft,
  checkedDiagnosticService,
} from './diagnostic-draft-data.js';
import { diagnosticOrderView } from './diagnostic-order-data.js';
interface Receipt {
  _id: Types.ObjectId;
  facilityId: Types.ObjectId;
  actorAccountId: Types.ObjectId;
  actorStaffId: Types.ObjectId;
  visitId: Types.ObjectId;
  patientId: Types.ObjectId;
  orderId: Types.ObjectId;
  idempotencyKey: string;
  requestHash: string;
  summary: DiagnosticIssueSummary;
  createdAt: Date;
}
const tx = {
  readPreference: 'primary',
  readConcern: { level: 'snapshot' },
  writeConcern: { w: 'majority' },
  maxCommitTimeMS: 5000,
} as const;
export class MongoDiagnosticIssueRepository implements DiagnosticIssueRepository {
  constructor(
    private readonly connection: Connection,
    private readonly clock: () => Date = () => new Date(),
  ) {}
  cancel(c:ClinicalContext,orderId:string,itemId:string,reason:unknown){return cancelDiagnosticItem(this.connection,c,orderId,itemId,reason);}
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
  private filter(c: ClinicalContext, x: IssueDiagnosticCommand) {
    return {
      facilityId: new Types.ObjectId(c.actor.facilityId),
      actorAccountId: new Types.ObjectId(c.actor.accountId),
      idempotencyKey: x.idempotencyKey,
    };
  }
  private hash(c: ClinicalContext, x: IssueDiagnosticCommand) {
    return createHash('sha256')
      .update(
        JSON.stringify([
          'shms:diagnostic-issue:v1',
          c.visit.id,
          x.expectedRecordVersion,
          x.expectedVisitVersion,
          x.expectedDraftVersion,
          x.reason,
          true,
        ]),
      )
      .digest('hex');
  }
  private async record(c: ClinicalContext, session: ClientSession) {
    const r = await this.db()
      .collection<ClinicalRecordDocument>('clinical_records')
      .findOne(this.scope(c), { session, maxTimeMS: 2000 });
    if (!r) throw new ClinicalError('RECORD_NOT_FOUND', 'Cần mở phiếu khám');
    try {
      if (
        !(r._id instanceof Types.ObjectId) ||
        !(r.patientId instanceof Types.ObjectId) ||
        !r.patientId.equals(c.visit.patientId) ||
        !Number.isSafeInteger(r.version) ||
        r.version < 0 ||
        r.version > 2147483647
      )
        throw Error('invalid');
      await new ClinicalRecordModel(r).validate();
    } catch {
      throw new ClinicalError('RECORD_DATA_INCONSISTENT', 'Phiếu khám không hợp lệ');
    }
    return r;
  }
  private async checkedDraft(
    c: ClinicalContext,
    x: IssueDiagnosticCommand,
    session: ClientSession,
  ) {
    if (c.visit.status !== 'IN_EXAMINATION')
      throw new ClinicalError('INVALID_VISIT_STATE', 'Chỉ gửi chỉ định khi đang khám');
    if (c.visit.version !== x.expectedVisitVersion)
      throw new ClinicalError('VERSION_CONFLICT', 'Lượt khám đã thay đổi');
    const r = await this.record(c, session);
    if (!canEditDraft(r.status) || r.signedAt || r.signedBy || r.latestSignedVersionId)
      throw new ClinicalError('INVALID_RECORD_STATE', 'Phiếu đã ký, không gửi chỉ định mới');
    if (r.version !== x.expectedRecordVersion)
      throw new ClinicalError('VERSION_CONFLICT', 'Phiếu khám đã thay đổi');
    const draft = await loadDiagnosticDraft(this.db(), c, r._id.toHexString(), session);
    if (!draft) throw new ClinicalError('DIAGNOSTIC_DRAFT_EMPTY', 'Chưa có chỉ định nháp');
    if (draft.version !== x.expectedDraftVersion)
      throw new ClinicalError('VERSION_CONFLICT', 'Bản nháp CLS đã thay đổi');
    if (!draft.items.length)
      throw new ClinicalError('DIAGNOSTIC_DRAFT_EMPTY', 'Không có dịch vụ để gửi');
    if (!draft.doctorId.equals(c.actor.staffId))
      throw new ClinicalError(
        'DIAGNOSTIC_AUTHOR_MISMATCH',
        'Cần bàn giao bản nháp của bác sĩ khác',
      );
    if (r.version >= 2147483647 || draft.version >= 2147483647)
      throw new ClinicalError('VERSION_LIMIT_REACHED', 'Đã đạt giới hạn version');
    return { r, draft };
  }
  private summary(op: string, o: DiagnosticOrderDocument): DiagnosticIssueSummary {
    const s = o.snapshot;
    return {
      operationId: op,
      orderId: s.orderId,
      orderNo: s.orderNo,
      eventId: o.eventId,
      status: 'ISSUED',
      recordVersion: s.recordVersionAtIssue,
      visitVersionAtIssue: s.visitVersionAtIssue,
      sourceDraftId: s.sourceDraftId,
      sourceDraftVersion: s.sourceDraftVersion,
      draftVersionAfterIssue: s.sourceDraftVersion + 1,
      issuedAt: s.issuedAt,
    };
  }
  private async replayReceipt(
    row: Receipt,
    c: ClinicalContext,
    x: IssueDiagnosticCommand,
    session?: ClientSession,
  ) {
    if (row.requestHash !== this.hash(c, x))
      throw new ClinicalError('IDEMPOTENCY_CONFLICT', 'Key đã dùng cho nội dung khác');
    try {
      for (const v of [
        row._id,
        row.facilityId,
        row.visitId,
        row.patientId,
        row.orderId,
        row.actorAccountId,
        row.actorStaffId,
      ])
        if (!(v instanceof Types.ObjectId)) throw Error('id');
      if (
        !row.actorAccountId.equals(c.actor.accountId) ||
        !row.actorStaffId.equals(c.actor.staffId) ||
        !row.facilityId.equals(c.actor.facilityId) ||
        !row.visitId.equals(c.visit.id) ||
        !row.patientId.equals(c.visit.patientId)
      )
        throw Error('scope');
      const o = await this.db()
        .collection<DiagnosticOrderDocument>('diagnostic_orders')
        .findOne(
          { _id: row.orderId, ...this.scope(c) },
          { ...(session ? { session } : {}), maxTimeMS: 2000 },
        );
      if (!o) throw Error('missing order');
      await diagnosticOrderView(o, c);
      const summary = this.summary(row._id.toHexString(), o);
      if (
        Object.keys(row.summary).length !== Object.keys(summary).length ||
        Object.entries(summary).some(
          ([k, v]) => row.summary[k as keyof DiagnosticIssueSummary] !== v,
        ) ||
        !(row.createdAt instanceof Date) ||
        row.createdAt.toISOString() !== summary.issuedAt
      )
        throw Error('receipt');
      return { summary, replayed: true };
    } catch {
      throw new ClinicalError(
        'DIAGNOSTIC_DATA_INCONSISTENT',
        'Receipt phát hành chỉ định không hợp lệ',
      );
    }
  }
  async replay(c: ClinicalContext, x: IssueDiagnosticCommand) {
    this.scope(c);
    const row = await this.db()
      .collection<Receipt>('diagnostic_order_issue_requests')
      .findOne(this.filter(c, x), { maxTimeMS: 2000 });
    return row ? this.replayReceipt(row, c, x) : null;
  }
  async draftForIssue(c: ClinicalContext, x: IssueDiagnosticCommand) {
    this.scope(c);
    return this.connection.transaction(async (session) => {
      const { r, draft } = await this.checkedDraft(c, x, session);
      return diagnosticDraftView(draft, c, r._id.toHexString());
    }, tx);
  }
  async issue(
    c: ClinicalContext,
    x: IssueDiagnosticCommand,
    services: readonly DiagnosticService[],
    correlationId: string,
  ) {
    const db = this.db(),
      filter = this.scope(c),
      receiptFilter = this.filter(c, x);
    try {
      return await this.connection.transaction(async (session) => {
        const receipts = db.collection<Receipt>('diagnostic_order_issue_requests'),
          prior = await receipts.findOne(receiptFilter, { session });
        if (prior) return this.replayReceipt(prior, c, x, session);
        const { r, draft } = await this.checkedDraft(c, x, session),
          view = await diagnosticDraftView(draft, c, r._id.toHexString());
        assertRoomWorkflowWritable(r,c);
        const orders = db.collection<DiagnosticOrderDocument>('diagnostic_orders');
        if ((await orders.countDocuments(filter, { session, maxTimeMS: 2000 })) >= 500)
          throw new ClinicalError(
            'DIAGNOSTIC_ORDER_LIMIT_REACHED',
            'Vượt giới hạn 500 đợt chỉ định trong lượt khám',
          );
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
            services.some((s) => !view.items.some((i) => i.serviceId === s.id))
          )
            throw Error('invalid');
        } catch {
          throw new ClinicalError(
            'DIAGNOSTIC_CATALOG_UNAVAILABLE',
            'Danh mục CLS trả dữ liệu không hợp lệ',
          );
        }
        for (const i of view.items) {
          const s = catalog.get(i.serviceId);
          if (!s)
            throw new ClinicalError(
              'DIAGNOSTIC_SERVICE_UNAVAILABLE',
              'Dịch vụ không còn hoạt động trong cơ sở',
            );
          if (
            s.version !== i.serviceSnapshot.version ||
            s.serviceCode !== i.serviceSnapshot.serviceCode ||
            s.name !== i.serviceSnapshot.name ||
            s.serviceType !== i.serviceSnapshot.serviceType
          )
            throw new ClinicalError(
              'DIAGNOSTIC_CATALOG_CHANGED',
              'Dịch vụ đã đổi; tải catalog và lưu lại bản nháp trước khi gửi',
            );
        }
        const now = this.clock();
        if (
          !(now instanceof Date) ||
          !Number.isFinite(now.getTime()) ||
          now < r.updatedAt ||
          now < draft.updatedAt
        )
          throw new ClinicalError('CLINICAL_UNAVAILABLE', 'Đồng hồ phát hành không hợp lệ');
        const orderId = new Types.ObjectId(),
          operationId = new Types.ObjectId(),
          eventId = randomUUID();
        const snapshot = parseDiagnosticSnapshot({
          orderId: orderId.toHexString(),
          orderNo: `CLS-${orderId.toHexString().toUpperCase()}`,
          facilityId: c.actor.facilityId,
          visitId: c.visit.id,
          patientId: c.visit.patientId,
          clinicalRecordId: r._id.toHexString(),
          doctorId: c.actor.staffId,
          actorAccountId: c.actor.accountId,
          sourceDraftId: draft._id.toHexString(),
          sourceDraftVersion: draft.version,
          recordVersionAtIssue: r.version + 1,
          visitVersionAtIssue: c.visit.version,
          issuedAt: now.toISOString(),
          items: view.items,
        });
        const contentHash = diagnosticContentHash(snapshot);
        const order: DiagnosticOrderDocument = {
          _id: orderId,
          ...filter,
          patientId: r.patientId,
          clinicalRecordId: r._id,
          sourceDraftId: draft._id,
          sourceDraftVersion: draft.version,
          status: 'ISSUED',
          version: 0,
          eventId,
          snapshot,
          contentHash,
          reason: x.reason,
          issuedAt: now,
          createdAt: now,
        };
        await diagnosticOrderView(order, c);
        const event = parseDiagnosticEvent({
          eventId,
          eventType: DIAGNOSTIC_EVENT_TYPE,
          schemaVersion: 'v1',
          producerService: 'clinical-service',
          aggregateType: 'DIAGNOSTIC_ORDER',
          aggregateId: snapshot.orderId,
          correlationId,
          occurredAt: now.toISOString(),
          payload: { ...snapshot, contentHash },
        });
        const fence = await db
          .collection<ClinicalRecordDocument>('clinical_records')
          .updateOne(
            {
              _id: r._id,
              ...filter,
              patientId: r.patientId,
              version: r.version,
              status: r.status,
              signedAt: null,
              signedBy: null,
              latestSignedVersionId: null,
            },
            { $inc: { version: 1 }, $set: { updatedAt: now } },
            { session },
          );
        if (fence.modifiedCount !== 1)
          throw new ClinicalError('VERSION_CONFLICT', 'Phiếu vừa được sửa hoặc ký');
        const consumed = await db
          .collection<DiagnosticDraftDocument>('diagnostic_order_drafts')
          .updateOne(
            {
              _id: draft._id,
              ...filter,
              clinicalRecordId: r._id,
              patientId: r.patientId,
              doctorId: draft.doctorId,
              version: draft.version,
              status: 'DRAFT',
            },
            { $set: { items: [], updatedAt: now }, $inc: { version: 1 } },
            { session },
          );
        if (consumed.modifiedCount !== 1)
          throw new ClinicalError('VERSION_CONFLICT', 'Bản nháp vừa thay đổi');
        await orders.insertOne(order, { session });
        const summary = this.summary(operationId.toHexString(), order);
        await db
          .collection('outbox_events')
          .insertOne(
            {
              _id: new Types.ObjectId(),
              facilityId: filter.facilityId,
              ...event,
              occurredAt: now,
              createdAt: now,
              updatedAt: now,
              version: 0,
              status: 'PENDING',
              attempts: 0,
              nextAttemptAt: now,
              publishedAt: null,
              lastError: null,
              leaseToken: null,
              leaseUntil: null,
            },
            { session },
          );
        await db
          .collection('audit_events')
          .insertOne(
            {
              _id: new Types.ObjectId(),
              facilityId: filter.facilityId,
              actorId: receiptFilter.actorAccountId,
              actorRoleSnapshot: 'DOCTOR',
              action: 'DIAGNOSTIC_ORDER_ISSUED',
              targetType: 'DIAGNOSTIC_ORDER',
              targetId: orderId.toHexString(),
              outcome: 'SUCCESS',
              reason: x.reason,
              correlationId,
              occurredAt: now,
              createdAt: now,
              metadata: {
                operationId: summary.operationId,
                visitId: c.visit.id,
                staffId: c.actor.staffId,
                sourceDraftId: summary.sourceDraftId,
                sourceDraftVersion: draft.version,
                draftVersionAfterIssue: draft.version + 1,
                recordVersion: r.version + 1,
                itemCount: view.items.length,
                eventId,
              },
            },
            { session },
          );
        await receipts.insertOne(
          {
            _id: operationId,
            ...receiptFilter,
            actorStaffId: new Types.ObjectId(c.actor.staffId),
            visitId: r.visitId,
            patientId: r.patientId,
            orderId,
            requestHash: this.hash(c, x),
            summary,
            createdAt: now,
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
          e.keyPattern?.idempotencyKey === 1
        ) {
          const prior = await this.replay(c, x);
          if (prior) return prior;
          throw new ClinicalError(
            'CLINICAL_UNAVAILABLE',
            'Gửi lại đúng key/body để lấy kết quả',
          );
        }
        if (e.keyPattern?.sourceDraftId === 1 && e.keyPattern?.sourceDraftVersion === 1)
          throw new ClinicalError('VERSION_CONFLICT', 'Phiên bản nháp đã được phát hành');
      }
      throw e;
    }
  }
  async detail(c: ClinicalContext, orderId: string) {
    const filter = this.scope(c);
    return this.connection.transaction(async (session) => {
      const r = await this.record(c, session),
        o = await this.db()
          .collection<DiagnosticOrderDocument>('diagnostic_orders')
          .findOne(
            { _id: new Types.ObjectId(orderId), ...filter },
            { session, maxTimeMS: 2000 },
          );
      if (!o)
        throw new ClinicalError(
          'DIAGNOSTIC_ORDER_NOT_FOUND',
          'Không tìm thấy chỉ định trong lượt khám',
        );
      const order = await diagnosticOrderView(o, c);
      if (order.clinicalRecordId !== r._id.toHexString())
        throw new ClinicalError('DIAGNOSTIC_DATA_INCONSISTENT', 'Chỉ định sai phiếu');
      const outbox = await this.db()
        .collection('outbox_events')
        .findOne(
          {
            eventId: o.eventId,
            facilityId: filter.facilityId,
            eventType: DIAGNOSTIC_EVENT_TYPE,
            aggregateId: orderId,
          },
          { session, maxTimeMS: 2000 },
        );
      try {
        if (
          !outbox ||
          !['PENDING', 'PROCESSING', 'FAILED', 'PUBLISHED', 'DEAD'].includes(outbox.status) ||
          !Number.isSafeInteger(outbox.attempts) ||
          outbox.attempts < 0
        )
          throw Error('outbox');
        const e = parseDiagnosticEvent({
          eventId: outbox.eventId,
          eventType: outbox.eventType,
          schemaVersion: outbox.schemaVersion,
          producerService: outbox.producerService,
          aggregateType: outbox.aggregateType,
          aggregateId: outbox.aggregateId,
          correlationId: outbox.correlationId,
          occurredAt: outbox.occurredAt.toISOString(),
          payload: outbox.payload,
        });
        if (e.payload.contentHash !== o.contentHash) throw Error('hash');
        if (
          outbox.status === 'PUBLISHED' &&
          (!(outbox.publishedAt instanceof Date) ||
            !Number.isFinite(outbox.publishedAt.getTime()))
        )
          throw Error('publishedAt');
        if (
          outbox.lastError !== null &&
          (typeof outbox.lastError !== 'string' || !/^[A-Z0-9_]{1,100}$/.test(outbox.lastError))
        )
          throw Error('error code');
        const delivery: DiagnosticDeliveryView = {
          status: outbox.status,
          attempts: outbox.attempts,
          publishedAt:
            outbox.publishedAt instanceof Date ? outbox.publishedAt.toISOString() : null,
          lastError: outbox.lastError,
        };
        return { order, delivery };
      } catch {
        throw new ClinicalError(
          'DIAGNOSTIC_DATA_INCONSISTENT',
          'Dữ liệu chuyển chỉ định không hợp lệ',
        );
      }
    }, tx);
  }
  async list(c: ClinicalContext, q: { page: number; limit: number }) {
    const filter = this.scope(c);
    return this.connection.transaction(async (session) => {
      const r = await this.record(c, session),
        rows = await this.db()
          .collection<DiagnosticOrderDocument>('diagnostic_orders')
          .find(filter, { session, maxTimeMS: 2000 })
          .sort({ issuedAt: -1, _id: -1 })
          .skip((q.page - 1) * q.limit)
          .limit(q.limit + 1)
          .toArray();
      const items = [];
      for (const row of rows.slice(0, q.limit)) {
        const o = await diagnosticOrderView(row, c);
        if (o.clinicalRecordId !== r._id.toHexString())
          throw new ClinicalError('DIAGNOSTIC_DATA_INCONSISTENT', 'Chỉ định sai phiếu');
        items.push({
          orderId: o.orderId,
          orderNo: o.orderNo,
          status: o.status,
          issuedAt: o.issuedAt,
          itemCount: o.items.length,
          eventId: o.eventId,
        });
      }
      return { items, hasMore: rows.length > q.limit };
    }, tx);
  }
}
// SHMS Clinical Pause Resume patch: v1
