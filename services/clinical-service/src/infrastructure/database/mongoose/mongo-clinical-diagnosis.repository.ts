import { createHash } from 'node:crypto';
import { Types, mongo, type Connection, type ClientSession } from 'mongoose';
import {
  canonicalDiagnoses,
  storedDiagnoses,
  type ClinicalDiagnosis,
} from '../../../domain/clinical-diagnosis.js';
import { assertRoomWorkflowWritable } from './clinical-room-workflow-guard.js';
import { canEditDraft } from '../../../domain/clinical-record.js';
import type { ClinicalContext } from '../../../application/ports/clinical-context.port.js';
import type {
  ClinicalDiagnosisRepository,
  DiagnosisView,
  DiagnosisSaveSummary,
  SaveDiagnosesCommand,
  DiagnosisHistoryQuery,
  DiagnosisHistoryItem,
} from '../../../application/ports/clinical-diagnosis.repository.js';
import { ClinicalError } from '../../../application/errors/clinical.error.js';
import {
  ClinicalRecordModel,
  type ClinicalRecordDocument,
} from './models/clinical-record.model.js';
import type { ClinicalRecordVersionDocument } from './models/clinical-record-version.model.js';
import { validateAndMapLatestSignedVersion } from './clinical-signed-version-view.js';
interface DiagnosisReceipt {
  _id: Types.ObjectId;
  facilityId: Types.ObjectId;
  actorAccountId: Types.ObjectId;
  actorStaffId: Types.ObjectId;
  recordId: Types.ObjectId;
  visitId: Types.ObjectId;
  patientId: Types.ObjectId;
  idempotencyKey: string;
  requestHash: string;
  beforeVersion: number;
  afterVersion: number;
  beforeDiagnoses: ClinicalDiagnosis[];
  summary: DiagnosisSaveSummary;
  reason: string;
  createdAt: Date;
}
const tx = {
  readPreference: 'primary',
  readConcern: { level: 'snapshot' },
  writeConcern: { w: 'majority' },
  maxCommitTimeMS: 5000,
} as const;
export class MongoClinicalDiagnosisRepository implements ClinicalDiagnosisRepository {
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
    if (!r) throw new ClinicalError('RECORD_NOT_FOUND', 'Chưa mở phiếu khám');
    try {
      if (
        !(r.patientId instanceof Types.ObjectId) ||
        !r.patientId.equals(c.visit.patientId) ||
        !(r._id instanceof Types.ObjectId) ||
        !Number.isSafeInteger(r.version)
      )
        throw Error('Invalid record scope');
      storedDiagnoses(r.draftDiagnoses);
      await new ClinicalRecordModel(r).validate();
    } catch {
      throw new ClinicalError(
        'RECORD_DATA_INCONSISTENT',
        'Phiếu/chẩn đoán không hợp lệ hoặc sai người bệnh',
      );
    }
    return r;
  }
  async read(c: ClinicalContext): Promise<DiagnosisView> {
    this.scope(c);
    return this.connection.transaction(async (session) => {
      const r = await this.record(c, session),
        signed = !canEditDraft(r.status);
      let diagnoses = storedDiagnoses(r.draftDiagnoses);
      if (signed) {
        const snapshot = await this.db()
          .collection<ClinicalRecordVersionDocument>('clinical_record_versions')
          .findOne(
            {
              _id: r.latestSignedVersionId!,
              clinicalRecordId: r._id,
              facilityId: r.facilityId,
              patientId: r.patientId,
              visitId: r.visitId,
            },
            { session, maxTimeMS: 2000 },
          );
        if (!snapshot)
          throw new ClinicalError('SIGNED_VERSION_INTEGRITY_ERROR', 'Thiếu bản ký đúng liên kết');
        diagnoses = (await validateAndMapLatestSignedVersion(snapshot, r)).diagnoses;
      }
      return {
        clinicalRecordId: r._id.toHexString(),
        visitId: c.visit.id,
        patientId: c.visit.patientId,
        facilityId: c.actor.facilityId,
        recordStatus: r.status,
        recordVersion: r.version,
        visitVersion: c.visit.version,
        source: signed ? 'SIGNED' : 'DRAFT',
        signedVersionId: r.latestSignedVersionId?.toHexString() ?? null,
        diagnoses,
        canEdit: !signed && ['IN_EXAMINATION','WAITING_RESULTS'].includes(c.visit.status) && r.roomWorkflow?.state!=='PENDING',
      };
    }, tx);
  }
  private receiptView(r: DiagnosisReceipt, c: ClinicalContext): DiagnosisHistoryItem {
    try {
      if (
        !(r._id instanceof Types.ObjectId) ||
        !(r.actorAccountId instanceof Types.ObjectId) ||
        !(r.actorStaffId instanceof Types.ObjectId) ||
        !r.facilityId.equals(c.actor.facilityId) ||
        !r.visitId.equals(c.visit.id) ||
        !r.patientId.equals(c.visit.patientId) ||
        !r.recordId.equals(r.summary.clinicalRecordId) ||
        r.summary.facilityId !== c.actor.facilityId ||
        r.summary.patientId !== c.visit.patientId ||
        r.summary.visitId !== c.visit.id ||
        r.summary.operationId !== r._id.toHexString() ||
        !Number.isSafeInteger(r.beforeVersion) ||
        r.beforeVersion < 0 ||
        r.afterVersion !== r.beforeVersion + 1 ||
        r.afterVersion > 2147483647 ||
        r.summary.recordVersion !== r.afterVersion ||
        !(r.createdAt instanceof Date) ||
        !Number.isFinite(r.createdAt.getTime()) ||
        !Array.isArray(r.beforeDiagnoses) ||
        !Array.isArray(r.summary.diagnoses) ||
        !Number.isSafeInteger(r.summary.visitVersionAtSave) ||
        r.summary.visitVersionAtSave < 0 ||
        typeof r.reason !== 'string' ||
        r.reason.trim().length < 3 ||
        r.reason.length > 500
      )
        throw Error('Invalid receipt');
      return {
        operationId: r._id.toHexString(),
        occurredAt: r.createdAt.toISOString(),
        actorAccountId: r.actorAccountId.toHexString(),
        actorStaffId: r.actorStaffId.toHexString(),
        beforeVersion: r.beforeVersion,
        afterVersion: r.afterVersion,
        reason: r.reason,
        beforeDiagnoses: storedDiagnoses(r.beforeDiagnoses),
        afterDiagnoses: storedDiagnoses(r.summary.diagnoses),
      };
    } catch {
      throw new ClinicalError('RECORD_DATA_INCONSISTENT', 'Lịch sử chẩn đoán không hợp lệ');
    }
  }
  private replay(r: DiagnosisReceipt, hash: string, c: ClinicalContext) {
    if (r.requestHash !== hash)
      throw new ClinicalError('IDEMPOTENCY_CONFLICT', 'Key đã dùng cho nội dung khác');
    this.receiptView(r, c);
    return { summary: r.summary, replayed: true };
  }
  async save(c: ClinicalContext, command: SaveDiagnosesCommand, correlationId: string) {
    const db = this.db(),
      filter = this.scope(c);
    const diagnoses = storedDiagnoses(command.diagnoses);
    const receiptFilter = {
      facilityId: filter.facilityId,
      actorAccountId: new Types.ObjectId(c.actor.accountId),
      idempotencyKey: command.idempotencyKey,
    };
    const hash = createHash('sha256')
      .update(
        JSON.stringify([
          'shms:diagnosis-save:v1',
          c.visit.id,
          command.expectedVersion,
          command.expectedVisitVersion,
          canonicalDiagnoses(diagnoses),
          command.reason,
        ]),
      )
      .digest('hex');
    try {
      return await this.connection.transaction(async (session) => {
        const receipts = db.collection<DiagnosisReceipt>('clinical_diagnosis_requests');
        const prior = await receipts.findOne(receiptFilter, { session });
        if (prior) return this.replay(prior, hash, c);
        if (!['IN_EXAMINATION','WAITING_RESULTS'].includes(c.visit.status))
          throw new ClinicalError('INVALID_VISIT_STATE', 'Chỉ sửa chẩn đoán khi đang khám hoặc chờ kết quả');
        if (c.visit.version !== command.expectedVisitVersion)
          throw new ClinicalError(
            'VERSION_CONFLICT',
            'Lượt khám đã thay đổi; tải lại và đối chiếu',
          );
        const current = await this.record(c, session);
        assertRoomWorkflowWritable(current,c);
        if (!canEditDraft(current.status))
          throw new ClinicalError('INVALID_RECORD_STATE', 'Phiếu đã ký không được sửa chẩn đoán');
        if (current.version !== command.expectedVersion)
          throw new ClinicalError(
            'VERSION_CONFLICT',
            'Phiếu đã thay đổi; giữ nội dung để đối chiếu',
          );
        if (current.version >= 2147483647)
          throw new ClinicalError('VERSION_LIMIT_REACHED', 'Phiếu đạt giới hạn version');
        const before = storedDiagnoses(current.draftDiagnoses);
        if (
          JSON.stringify(canonicalDiagnoses(before)) ===
          JSON.stringify(canonicalDiagnoses(diagnoses))
        )
          throw new ClinicalError('DIAGNOSIS_NO_CHANGE', 'Danh sách chẩn đoán không thay đổi');
        const now = this.clock(),
          operationId = new Types.ObjectId();
        const next = {
          ...current,
          draftDiagnoses: diagnoses,
          status: 'IN_PROGRESS' as const,
          version: current.version + 1,
          updatedAt: now,
        };
        await new ClinicalRecordModel(next).validate();
        const updated = await db.collection<ClinicalRecordDocument>('clinical_records').updateOne(
          {
            ...filter,
            _id: current._id,
            patientId: current.patientId,
            status: current.status,
            version: command.expectedVersion,
            latestSignedVersionId: null,
            signedAt: null,
            signedBy: null,
          },
          {
            $set: { draftDiagnoses: diagnoses, status: next.status, updatedAt: now },
            $inc: { version: 1 },
          },
          { session },
        );
        if (updated.matchedCount !== 1 || updated.modifiedCount !== 1)
          throw new ClinicalError(
            'VERSION_CONFLICT',
            'Phiếu vừa được sửa hoặc ký bởi yêu cầu khác',
          );
        const summary: DiagnosisSaveSummary = {
          operationId: operationId.toHexString(),
          clinicalRecordId: current._id.toHexString(),
          visitId: c.visit.id,
          patientId: c.visit.patientId,
          facilityId: c.actor.facilityId,
          recordVersion: next.version,
          visitVersionAtSave: c.visit.version,
          diagnoses,
        };
        await db.collection('audit_events').insertOne(
          {
            _id: new Types.ObjectId(),
            facilityId: filter.facilityId,
            actorId: receiptFilter.actorAccountId,
            actorRoleSnapshot: 'DOCTOR',
            action: 'CLINICAL_DIAGNOSES_SAVED',
            targetType: 'CLINICAL_RECORD',
            targetId: current._id.toHexString(),
            outcome: 'SUCCESS',
            reason: command.reason,
            correlationId,
            occurredAt: now,
            createdAt: now,
            metadata: {
              staffId: c.actor.staffId,
              visitId: c.visit.id,
              beforeVersion: current.version,
              afterVersion: next.version,
              previousCount: before.length,
              nextCount: diagnoses.length,
              operationId: operationId.toHexString(),
            },
          },
          { session },
        );
        await receipts.insertOne(
          {
            _id: operationId,
            ...receiptFilter,
            actorStaffId: new Types.ObjectId(c.actor.staffId),
            recordId: current._id,
            visitId: current.visitId,
            patientId: current.patientId,
            requestHash: hash,
            beforeVersion: current.version,
            afterVersion: next.version,
            beforeDiagnoses: before,
            summary,
            reason: command.reason,
            createdAt: now,
          },
          { session },
        );
        return { summary, replayed: false };
      }, tx);
    } catch (e: unknown) {
      if (
        e instanceof mongo.MongoServerError &&
        e.code === 11000 &&
        e.keyPattern?.facilityId === 1 &&
        e.keyPattern?.actorAccountId === 1 &&
        e.keyPattern?.idempotencyKey === 1 &&
        Object.keys(e.keyPattern).length === 3
      ) {
        const receipt = await db
          .collection<DiagnosisReceipt>('clinical_diagnosis_requests')
          .findOne(receiptFilter, { maxTimeMS: 2000 });
        if (receipt) return this.replay(receipt, hash, c);
        throw new ClinicalError(
          'CLINICAL_UNAVAILABLE',
          'Chưa đọc được kết quả; gửi lại cùng key/body',
        );
      }
      throw e;
    }
  }
  async history(c: ClinicalContext, query: DiagnosisHistoryQuery) {
    const filter = this.scope(c);
    return this.connection.transaction(async (session) => {
      const r = await this.record(c, session);
      const rows = await this.db()
        .collection<DiagnosisReceipt>('clinical_diagnosis_requests')
        .find(
          {
            ...filter,
            recordId: r._id,
            patientId: r.patientId,
          },
          { session, maxTimeMS: 2000 },
        )
        .sort({ afterVersion: -1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit + 1)
        .toArray();
      return {
        items: rows.slice(0, query.limit).map((row) => this.receiptView(row, c)),
        hasMore: rows.length > query.limit,
      };
    }, tx);
  }
}
// SHMS Clinical Pause Resume patch: v1
