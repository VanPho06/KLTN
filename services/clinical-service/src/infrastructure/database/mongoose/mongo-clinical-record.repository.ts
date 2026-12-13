import { storedDiagnoses } from '../../../domain/clinical-diagnosis.js';
import { assertRoomWorkflowWritable } from './clinical-room-workflow-guard.js';
import {hasCancellationFence} from '../../visit-cancellation.js';
import { createHash } from 'node:crypto';
import { Types, mongo, type Connection } from 'mongoose';
import { DRAFT_FIELDS, canEditDraft, emptyDraft } from '../../../domain/clinical-record.js';
import type { ClinicalContext } from '../../../application/ports/clinical-context.port.js';
import type {
  ClinicalRecordRepository,
  ClinicalRecordView,
  OpenClinicalRecordResult,
} from '../../../application/ports/clinical-record.repository.js';
import type {
  SaveClinicalDraftCommand,
  SaveClinicalDraftResult,
  ClinicalDraftSaveSummary,
  DraftHistoryQuery,
  DraftHistoryItem,
} from '../../../application/ports/clinical-draft.types.js';
import { ClinicalError } from '../../../application/errors/clinical.error.js';
import {
  ClinicalRecordModel,
  type ClinicalRecordDocument,
} from './models/clinical-record.model.js';

interface DraftSaveReceipt {
  _id: Types.ObjectId;
  facilityId: Types.ObjectId;
  actorAccountId: Types.ObjectId;
  idempotencyKey: string;
  requestHash: string;
  recordId: Types.ObjectId;
  summary: ClinicalDraftSaveSummary;
  createdAt: Date;
}
interface DraftAudit {
  _id: Types.ObjectId;
  actorId: Types.ObjectId;
  occurredAt: Date;
  metadata: {
    staffId: string;
    beforeVersion: number;
    afterVersion: number;
    changedFields: string[];
  };
}

export class MongoClinicalRecordRepository implements ClinicalRecordRepository {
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
  private filter(c: ClinicalContext) {
    return {
      facilityId: new Types.ObjectId(c.actor.facilityId),
      visitId: new Types.ObjectId(c.visit.id),
    };
  }
  private async view(r: ClinicalRecordDocument, c: ClinicalContext): Promise<ClinicalRecordView> {
    if (r.patientId?.toHexString() !== c.visit.patientId)
      throw new ClinicalError(
        'RECORD_DATA_INCONSISTENT',
        'Người bệnh trên phiếu không khớp lượt khám',
      );
    try {
      storedDiagnoses(r.draftDiagnoses);
      await new ClinicalRecordModel(r).validate();
    } catch {
      throw new ClinicalError('RECORD_DATA_INCONSISTENT', 'Dữ liệu phiếu không hợp lệ');
    }
    return {
      draftDiagnoses: storedDiagnoses(r.draftDiagnoses),
      id: r._id.toHexString(),
      facilityId: r.facilityId.toHexString(),
      visitId: r.visitId.toHexString(),
      patientId: r.patientId.toHexString(),
      draftContent: {
        chiefComplaint: r.draftContent.chiefComplaint,
        history: r.draftContent.history,
        examination: r.draftContent.examination,
        assessment: r.draftContent.assessment,
        plan: r.draftContent.plan,
        followUp: r.draftContent.followUp,
      },
      status: r.status,
      latestSignedVersionId: r.latestSignedVersionId?.toHexString() ?? null,
      signedAt: r.signedAt?.toISOString() ?? null,
      signedBy: r.signedBy?.toHexString() ?? null,
      version: r.version,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    };
  }
  async find(c: ClinicalContext): Promise<ClinicalRecordView | null> {
    const r = await this.db()
      .collection<ClinicalRecordDocument>('clinical_records')
      .findOne(this.filter(c), { maxTimeMS: 2000 });
    return r ? this.view(r, c) : null;
  }
  private replay(
    receipt: DraftSaveReceipt,
    hash: string,
    c: ClinicalContext,
  ): SaveClinicalDraftResult {
    if (receipt.requestHash !== hash)
      throw new ClinicalError(
        'IDEMPOTENCY_CONFLICT',
        'Idempotency-Key đã được dùng cho nội dung khác',
      );
    const r = receipt.summary.record;
    if (
      r.facilityId !== c.actor.facilityId ||
      r.visitId !== c.visit.id ||
      r.patientId !== c.visit.patientId
    ) {
      throw new ClinicalError(
        'RECORD_DATA_INCONSISTENT',
        'Kết quả lưu trước không khớp ngữ cảnh lượt khám',
      );
    }
    // Return the original committed response; GET /record returns the latest record.
    return { summary: receipt.summary, replayed: true };
  }
  async saveDraft(
    c: ClinicalContext,
    command: SaveClinicalDraftCommand,
    correlationId: string,
  ): Promise<SaveClinicalDraftResult> {
    const db = this.db(),
      filter = this.filter(c);
    const receiptFilter = {
      facilityId: filter.facilityId,
      actorAccountId: new Types.ObjectId(c.actor.accountId),
      idempotencyKey: command.idempotencyKey,
    };
    // Fixed field order makes the hash independent of JSON property order in an HTTP request.
    const hash = createHash('sha256')
      .update(
        JSON.stringify([
          'shms:clinical-draft-save:v1',
          c.visit.id,
          command.expectedVersion,
          command.expectedVisitVersion,
          DRAFT_FIELDS.map((field) => command.draftContent[field]),
        ]),
      )
      .digest('hex');
    try {
      return await this.connection.transaction(
        async (session) => {
          const receipts = db.collection<DraftSaveReceipt>('clinical_draft_save_requests');
          const previous = await receipts.findOne(receiptFilter, { session });
          if (previous) return this.replay(previous, hash, c);
          if (c.visit.version !== command.expectedVisitVersion) {
            throw new ClinicalError(
              'VERSION_CONFLICT',
              'Lượt khám đã thay đổi; tải lại và đối chiếu trước khi lưu',
            );
          }
          const records = db.collection<ClinicalRecordDocument>('clinical_records');
          const current = await records.findOne(filter, { session });
          if (!current)
            throw new ClinicalError('RECORD_NOT_FOUND', 'Chưa mở phiếu khám cho lượt này');
          await this.view(current, c);
          assertRoomWorkflowWritable(current,c);
          if (!canEditDraft(current.status))
            throw new ClinicalError(
              'INVALID_RECORD_STATE',
              'Chỉ được lưu phiếu DRAFT hoặc IN_PROGRESS',
            );
          if (current.version !== command.expectedVersion)
            throw new ClinicalError(
              'VERSION_CONFLICT',
              'Phiếu khám đã thay đổi; giữ nội dung đang nhập để đối chiếu',
            );
          if (current.version >= 2147483647)
            throw new ClinicalError('VERSION_LIMIT_REACHED', 'Phiếu đã đạt giới hạn version');
          const now = this.clock(),
            operationId = new Types.ObjectId();
          const next: ClinicalRecordDocument = {
            ...current,
            draftContent: { ...command.draftContent },
            status: 'IN_PROGRESS',
            version: current.version + 1,
            updatedAt: now,
          };
          const record = await this.view(next, c);
          const changedFields = DRAFT_FIELDS.filter(
            (field) => current.draftContent[field] !== next.draftContent[field],
          );
          const result = await records.updateOne(
            {
              ...filter,
              _id: current._id,
              patientId: current.patientId,
              version: command.expectedVersion,
              status: current.status,
              latestSignedVersionId: null,
              signedAt: null,
              signedBy: null,
            },
            {
              $set: { draftContent: next.draftContent, status: next.status, updatedAt: now },
              $inc: { version: 1 },
            },
            { session },
          );
          if (result.matchedCount !== 1 || result.modifiedCount !== 1)
            throw new ClinicalError('VERSION_CONFLICT', 'Phiếu đã được thay đổi bởi yêu cầu khác');
          const summary: ClinicalDraftSaveSummary = {
            operationId: operationId.toHexString(),
            record,
            visitVersionAtSave: c.visit.version,
          };
          await db.collection('audit_events').insertOne(
            {
              _id: new Types.ObjectId(),
              facilityId: filter.facilityId,
              actorId: receiptFilter.actorAccountId,
              actorRoleSnapshot: 'DOCTOR',
              action: 'CLINICAL_DRAFT_SAVED',
              targetType: 'CLINICAL_RECORD',
              targetId: current._id.toHexString(),
              outcome: 'SUCCESS',
              reason: null,
              correlationId,
              occurredAt: now,
              createdAt: now,
              metadata: {
                staffId: c.actor.staffId,
                visitId: c.visit.id,
                visitVersionAtSave: c.visit.version,
                beforeVersion: current.version,
                afterVersion: next.version,
                changedFields,
              },
            },
            { session },
          );
          await receipts.insertOne(
            {
              _id: operationId,
              ...receiptFilter,
              requestHash: hash,
              recordId: current._id,
              summary,
              createdAt: now,
            },
            { session },
          );
          return { summary, replayed: false };
        },
        {
          readPreference: 'primary',
          readConcern: { level: 'snapshot' },
          writeConcern: { w: 'majority' },
          maxCommitTimeMS: 5000,
        },
      );
    } catch (e: unknown) {
      // A competing request can win the same receipt key. Handle only this exact unique index.
      if (
        e instanceof mongo.MongoServerError &&
        e.code === 11000 &&
        e.keyPattern?.facilityId === 1 &&
        e.keyPattern?.actorAccountId === 1 &&
        e.keyPattern?.idempotencyKey === 1 &&
        Object.keys(e.keyPattern).length === 3
      ) {
        const receipt = await db
          .collection<DraftSaveReceipt>('clinical_draft_save_requests')
          .findOne(receiptFilter, { maxTimeMS: 2000 });
        if (receipt) return this.replay(receipt, hash, c);
        throw new ClinicalError(
          'CLINICAL_UNAVAILABLE',
          'Chưa đọc được kết quả lưu; gửi lại cùng key và body',
        );
      }
      throw e;
    }
  }
  async draftHistory(
    c: ClinicalContext,
    query: DraftHistoryQuery,
  ): Promise<{ items: DraftHistoryItem[]; hasMore: boolean }> {
    const record = await this.find(c);
    if (!record) throw new ClinicalError('RECORD_NOT_FOUND', 'Chưa mở phiếu khám cho lượt này');
    const rows = await this.db()
      .collection<DraftAudit>('audit_events')
      .find(
        {
          facilityId: new Types.ObjectId(c.actor.facilityId),
          targetType: 'CLINICAL_RECORD',
          targetId: record.id,
          action: 'CLINICAL_DRAFT_SAVED',
          outcome: 'SUCCESS',
        },
        { maxTimeMS: 2000 },
      )
      .sort({ occurredAt: -1, _id: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit + 1)
      .toArray();
    const items = rows.slice(0, query.limit).map((r): DraftHistoryItem => {
      const m = r.metadata;
      if (
        !(r._id instanceof Types.ObjectId) ||
        !(r.actorId instanceof Types.ObjectId) ||
        !(r.occurredAt instanceof Date) ||
        !Number.isFinite(r.occurredAt.getTime()) ||
        !m ||
        typeof m.staffId !== 'string' ||
        !/^[a-f0-9]{24}$/i.test(m.staffId) ||
        !Number.isSafeInteger(m.beforeVersion) ||
        m.beforeVersion < 0 ||
        !Number.isSafeInteger(m.afterVersion) ||
        m.afterVersion !== m.beforeVersion + 1 ||
        !Array.isArray(m.changedFields) ||
        !m.changedFields.every((field) => (DRAFT_FIELDS as readonly string[]).includes(field))
      ) {
        throw new ClinicalError('RECORD_DATA_INCONSISTENT', 'Lịch sử lưu nháp không hợp lệ');
      }
      return {
        id: r._id.toHexString(),
        occurredAt: r.occurredAt.toISOString(),
        actorAccountId: r.actorId.toHexString(),
        actorStaffId: m.staffId,
        beforeVersion: m.beforeVersion,
        afterVersion: m.afterVersion,
        changedFields: m.changedFields,
      };
    });
    return { items, hasMore: rows.length > query.limit };
  }
  async open(c: ClinicalContext, correlationId: string): Promise<OpenClinicalRecordResult> {
    const db = this.db(),
      filter = this.filter(c);
    try {
      return await this.connection.transaction(
        async (session) => {
          if(await hasCancellationFence(db,session,c.actor.facilityId,c.visit.id))throw new ClinicalError('INVALID_RECORD_STATE','Lượt khám đã hủy');
          const records = db.collection<ClinicalRecordDocument>('clinical_records');
          const existing = await records.findOne(filter, { session });
          if (existing) return { record: await this.view(existing, c), created: false };
          const now = this.clock();
          const record: ClinicalRecordDocument = {
            _id: new Types.ObjectId(),
            ...filter,
            patientId: new Types.ObjectId(c.visit.patientId),
            draftDiagnoses: [],
            draftContent: emptyDraft(),
            status: 'DRAFT',
            latestSignedVersionId: null,
            signedAt: null,
            signedBy: null,
            version: 0,
            createdAt: now,
            updatedAt: now,
          };
          const view = await this.view(record, c);
          await records.insertOne(record, { session });
          await db
            .collection('audit_events')
            .insertOne(
              {
                _id: new Types.ObjectId(),
                facilityId: filter.facilityId,
                actorId: new Types.ObjectId(c.actor.accountId),
                actorRoleSnapshot: 'DOCTOR',
                action: 'CLINICAL_RECORD_CREATED',
                targetType: 'CLINICAL_RECORD',
                targetId: record._id.toHexString(),
                outcome: 'SUCCESS',
                reason: null,
                correlationId,
                occurredAt: now,
                createdAt: now,
                metadata: {
                  staffId: c.actor.staffId,
                  visitId: c.visit.id,
                  visitVersionAtOpen: c.visit.version,
                },
              },
              { session },
            );
          return { record: view, created: true };
        },
        {
          readPreference: 'primary',
          readConcern: { level: 'snapshot' },
          writeConcern: { w: 'majority' },
          maxCommitTimeMS: 5000,
        },
      );
    } catch (e: unknown) {
      // Only handle a collision on the natural business key; never swallow unrelated errors.
      if (
        e instanceof mongo.MongoServerError &&
        e.code === 11000 &&
        e.keyPattern?.facilityId === 1 &&
        e.keyPattern?.visitId === 1 &&
        Object.keys(e.keyPattern).length === 2
      ) {
        const winner = await this.find(c);
        if (winner) return { record: winner, created: false };
        throw new ClinicalError(
          'CLINICAL_UNAVAILABLE',
          'Đang có yêu cầu mở phiếu khác; tải lại trạng thái',
        );
      }
      throw e;
    }
  }
}
// SHMS Clinical Pause Resume patch: v1
