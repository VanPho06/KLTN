import { createHash } from 'node:crypto';
import { Types, mongo, type Connection } from 'mongoose';
import {
  isOpenAlert,
  MAX_ACTIVE_ALERTS,
  alertText,
  AlertRuleError,
} from '../../../domain/patient-alert.js';
import { canEditDraft } from '../../../domain/clinical-record.js';
import { ClinicalError } from '../../../application/errors/clinical.error.js';
import type { ClinicalContext } from '../../../application/ports/clinical-context.port.js';
import type {
  PatientAlertRepository,
  PatientAlertCommand,
  AlertAction,
  AlertWriteSummary,
  AlertWriteResult,
  AlertListQuery,
  PatientAlertList,
  PatientAlertHistory,
} from '../../../application/ports/patient-alert.repository.js';
import {
  ClinicalRecordModel,
  type ClinicalRecordDocument,
} from './models/clinical-record.model.js';
import type { PatientAlertDocument } from './models/patient-alert.model.js';
import {
  alertView,
  validateAlert,
  readAlertSet,
  lockAlertSet,
  activeAlerts,
  type PatientAlertSet,
} from './patient-alert-data.js';
interface Receipt {
  _id: Types.ObjectId;
  facilityId: Types.ObjectId;
  actorAccountId: Types.ObjectId;
  idempotencyKey: string;
  requestHash: string;
  summary: AlertWriteSummary;
  createdAt: Date;
}
interface Revision {
  _id: Types.ObjectId;
  facilityId: Types.ObjectId;
  patientId: Types.ObjectId;
  alertId: Types.ObjectId;
  version: number;
  action: AlertAction;
  reason: string | null;
  actorAccountId: Types.ObjectId;
  actorStaffId: Types.ObjectId;
  performedInVisitId: Types.ObjectId;
  createdAt: Date;
  snapshot: PatientAlertDocument;
}
function requestHash(c: ClinicalContext, cmd: PatientAlertCommand) {
  const data = cmd.action === 'CREATE' || cmd.action === 'UPDATE' ? cmd.content : null;
  return createHash('sha256')
    .update(
      JSON.stringify([
        'shms:patient-alert-write:v1',
        c.visit.id,
        cmd.action,
        cmd.expectedVersion,
        cmd.expectedVisitVersion,
        cmd.action === 'CREATE' ? null : cmd.targetId,
        cmd.action === 'CREATE' ? null : cmd.expectedAlertVersion,
        cmd.action === 'CREATE' ? null : cmd.reason,
        data ? [data.alertType, data.code, data.description, data.severity] : null,
        ...(cmd.afterCompletion?['after-completion:v1']:[]),
      ]),
    )
    .digest('hex');
}
function replay(r: Receipt, hash: string, c: ClinicalContext): AlertWriteResult {
  if (r.requestHash !== hash)
    throw new ClinicalError('IDEMPOTENCY_CONFLICT', 'Key đã được dùng cho yêu cầu cảnh báo khác');
  if (
    r.summary.visitId !== c.visit.id ||
    r.summary.alert.patientId !== c.visit.patientId ||
    r.summary.alert.facilityId !== c.actor.facilityId
  )
    throw new ClinicalError('ALERT_DATA_INCONSISTENT', 'Receipt không khớp ngữ cảnh');
  return { summary: r.summary, replayed: true };
}
export class MongoPatientAlertRepository implements PatientAlertRepository {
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
    return {
      facilityId: new Types.ObjectId(c.actor.facilityId),
      patientId: new Types.ObjectId(c.visit.patientId),
    };
  }
  async write(
    c: ClinicalContext,
    cmd: PatientAlertCommand,
    correlationId: string,
  ): Promise<AlertWriteResult> {
    const db = this.db(),
      scope = this.scope(c),
      key = {
        facilityId: scope.facilityId,
        actorAccountId: new Types.ObjectId(c.actor.accountId),
        idempotencyKey: cmd.idempotencyKey,
      },
      hash = requestHash(c, cmd);
    try {
      return await this.connection.transaction(
        async (session) => {
          const receipts = db.collection<Receipt>('patient_alert_requests');
          const previous = await receipts.findOne(key, { session });
          if (previous) return replay(previous, hash, c);
          const after=cmd.afterCompletion===true;
          if (after ? (!['CLINICALLY_COMPLETED','CLOSED'].includes(c.visit.status)||!['UPDATE','VOID'].includes(cmd.action)) : c.visit.status !== 'IN_EXAMINATION')
            throw new ClinicalError(
              'INVALID_VISIT_STATE',
              'Chỉ thay đổi cảnh báo qua lượt khám đang IN_EXAMINATION',
            );
          if (c.visit.version !== cmd.expectedVisitVersion)
            throw new ClinicalError('VERSION_CONFLICT', 'Lượt khám đã thay đổi');
          const visitId = new Types.ObjectId(c.visit.id),
            records = db.collection<ClinicalRecordDocument>('clinical_records');
          const record = await records.findOne(
            { facilityId: scope.facilityId, visitId },
            { session },
          );
          if (!record) throw new ClinicalError('RECORD_NOT_FOUND', 'Hãy mở phiếu khám trước');
          try {
            if (
              !(record.patientId instanceof Types.ObjectId) ||
              !record.patientId.equals(scope.patientId)
            )
              throw Error('patient');
            await new ClinicalRecordModel(record).validate();
          } catch {
            throw new ClinicalError(
              'RECORD_DATA_INCONSISTENT',
              'Phiếu không khớp người bệnh hoặc cấu trúc dữ liệu',
            );
          }
          if (after ? !['SIGNED','AMENDED'].includes(record.status) : !canEditDraft(record.status))
            throw new ClinicalError(
              'INVALID_RECORD_STATE',
              'Phiếu đã ký; dùng một lượt khám đang mở hợp lệ để cập nhật danh sách người bệnh',
            );
          if (record.version !== cmd.expectedVersion)
            throw new ClinicalError('VERSION_CONFLICT', 'Phiếu đã thay đổi; đọc lại');
          if (record.version >= 2147483647)
            throw new ClinicalError('VERSION_LIMIT_REACHED', 'Phiếu đã đạt giới hạn version');
          const now = this.clock();
          if (!Number.isFinite(+now) || now < record.updatedAt)
            throw new ClinicalError('ALERT_DATA_INCONSISTENT', 'Đồng hồ ghi nhận không nhất quán');
          // Every alert mutation and every NEW signature writes this same per-patient fence.
          const state = await lockAlertSet(db, session, scope, now);
          if (state.revision >= 2147483647)
            throw new ClinicalError(
              'VERSION_LIMIT_REACHED',
              'Danh sách cảnh báo đã đạt giới hạn revision',
            );
          const alerts = db.collection<PatientAlertDocument>('patient_alerts');
          const current =
            cmd.action === 'CREATE'
              ? null
              : await alerts.findOne(
                  { ...scope, _id: new Types.ObjectId(cmd.targetId) },
                  { session },
                );
          if (cmd.action !== 'CREATE' && !current)
            throw new ClinicalError(
              'ALERT_NOT_FOUND',
              'Không tìm thấy cảnh báo của người bệnh tại cơ sở',
            );
          if (current) {
            await validateAlert(current, scope);
            if (!isOpenAlert(current.status))
              throw new ClinicalError(
                'INVALID_ALERT_STATE',
                'Cảnh báo đã kết thúc hoặc được đánh dấu nhập nhầm',
              );
            if (cmd.action === 'CREATE') throw new Error('Unexpected create target');
            if (current.version !== cmd.expectedAlertVersion)
              throw new ClinicalError('VERSION_CONFLICT', 'Cảnh báo đã được người khác cập nhật');
            if(after){
              // Explicit current alert maintenance only from its own originating visit.
              // A newer encounter/revision cannot be overwritten from an older chart.
              const latest=await db.collection<Revision>('patient_alert_revisions').findOne({...scope,alertId:current._id,version:current.version},{session});
              if(!current.sourceVisitId?.equals(visitId)||!latest?.performedInVisitId.equals(visitId))throw new ClinicalError('FORBIDDEN','Cảnh báo đã được ghi nhận/cập nhật ở lượt khác; dùng lượt khám đang mở phù hợp');
            }
            if (current.version >= 2147483647)
              throw new ClinicalError('VERSION_LIMIT_REACHED', 'Cảnh báo đạt giới hạn version');
            if (now < current.updatedAt)
              throw new ClinicalError(
                'ALERT_DATA_INCONSISTENT',
                'Đồng hồ cảnh báo không nhất quán',
              );
          }
          if (cmd.action === 'CREATE' || cmd.action === 'UPDATE') {
            const open = await activeAlerts(db, session, scope);
            if (cmd.action === 'CREATE' && open.length >= MAX_ACTIVE_ALERTS)
              throw new ClinicalError('ALERT_LIMIT_REACHED', 'Tối đa 100 cảnh báo đang mở');
            if (
              cmd.content.code !== null &&
              open.some(
                (a) =>
                  !a._id.equals(current?._id) &&
                  a.alertType === cmd.content.alertType &&
                  a.code === cmd.content.code,
              )
            )
              throw new ClinicalError(
                'DUPLICATE_ALERT_CODE',
                'Đã có cảnh báo đang mở cùng loại và mã; xem lại trước khi tạo/sửa',
              );
          }
          const staffId = new Types.ObjectId(c.actor.staffId);
          let next: PatientAlertDocument;
          if (cmd.action === 'CREATE')
            next = {
              _id: new Types.ObjectId(),
              ...scope,
              ...cmd.content,
              sourceVisitId: visitId,
              recordedBy: staffId,
              verifiedBy: null,
              status: 'ACTIVE',
              effectiveFrom: now,
              effectiveTo: null,
              version: 0,
              createdAt: now,
              updatedAt: now,
            };
          else {
            next = { ...current!, version: current!.version + 1, updatedAt: now };
            if (cmd.action === 'UPDATE') {
              if (
                (['alertType', 'code', 'description', 'severity'] as const).every(
                  (k) => current![k] === cmd.content[k],
                )
              )
                throw new ClinicalError('ALERT_NO_CHANGE', 'Nội dung không thay đổi');
              Object.assign(next, cmd.content, { status: 'ACTIVE', verifiedBy: null });
            } else if (cmd.action === 'VERIFY') {
              if (current!.status !== 'ACTIVE')
                throw new ClinicalError('INVALID_ALERT_STATE', 'Chỉ xác minh cảnh báo ACTIVE');
              next.status = 'VERIFIED';
              next.verifiedBy = staffId;
            } else if (cmd.action === 'RESOLVE') {
              if (now <= current!.effectiveFrom)
                throw new ClinicalError(
                  'INVALID_ALERT_STATE',
                  'Thời điểm kết thúc phải sau thời điểm bắt đầu; thử lại khi đồng hồ đã tiến',
                );
              next.status = 'RESOLVED';
              next.effectiveTo = now;
            } else {
              next.status = 'ENTERED_IN_ERROR';
              next.effectiveTo = now > current!.effectiveFrom ? now : null;
            }
          }
          await validateAlert(next, scope);
          const changed = await records.updateOne(
            {
              _id: record._id,
              facilityId: scope.facilityId,
              patientId: scope.patientId,
              visitId,
              status: record.status,
              version: cmd.expectedVersion,
              latestSignedVersionId: after ? record.latestSignedVersionId : null,
              signedAt: after ? record.signedAt : null,
              signedBy: after ? record.signedBy : null,
            },
            { $inc: { version: 1 }, $set: { updatedAt: now } },
            { session },
          );
          if (changed.matchedCount !== 1 || changed.modifiedCount !== 1)
            throw new ClinicalError('VERSION_CONFLICT', 'Phiếu vừa thay đổi hoặc được ký');
          if (!current) await alerts.insertOne(next, { session });
          else {
            const { _id, facilityId, patientId, ...changes } = next;
            const update = await alerts.updateOne(
              { ...scope, _id: current._id, version: current.version, status: current.status },
              { $set: changes },
              { session },
            );
            if (update.matchedCount !== 1 || update.modifiedCount !== 1)
              throw new ClinicalError('VERSION_CONFLICT', 'Cảnh báo vừa thay đổi');
          }
          const bumped = await db
            .collection<PatientAlertSet>('patient_alert_sets')
            .updateOne(
              {
                ...scope,
                _id: state._id,
                revision: state.revision,
                lockVersion: state.lockVersion,
              },
              { $inc: { revision: 1 } },
              { session },
            );
          if (bumped.modifiedCount !== 1)
            throw new ClinicalError('VERSION_CONFLICT', 'Danh sách cảnh báo vừa thay đổi');
          const reason = cmd.action === 'CREATE' ? null : cmd.reason;
          await db
            .collection<Revision>('patient_alert_revisions')
            .insertOne(
              {
                _id: new Types.ObjectId(),
                ...scope,
                alertId: next._id,
                version: next.version,
                action: cmd.action,
                reason,
                actorAccountId: key.actorAccountId,
                actorStaffId: staffId,
                performedInVisitId: visitId,
                createdAt: now,
                snapshot: next,
              },
              { session },
            );
          const operationId = new Types.ObjectId(),
            summary: AlertWriteSummary = {
              operationId: operationId.toHexString(),
              visitId: c.visit.id,
              recordId: record._id.toHexString(),
              recordVersion: record.version + 1,
              visitVersionAtWrite: c.visit.version,
              alertRevision: state.revision + 1,
              alert: alertView(next),
            };
          await db
            .collection('audit_events')
            .insertOne(
              {
                _id: new Types.ObjectId(),
                facilityId: scope.facilityId,
                actorId: key.actorAccountId,
                actorRoleSnapshot: 'DOCTOR',
                action: 'PATIENT_ALERT_' + cmd.action,
                targetType: 'PATIENT_ALERT',
                targetId: next._id.toHexString(),
                outcome: 'SUCCESS',
                reason,
                correlationId,
                occurredAt: now,
                createdAt: now,
                metadata: {
                  staffId: c.actor.staffId,
                  patientId: c.visit.patientId,
                  performedInVisitId: c.visit.id,
                  recordId: summary.recordId,
                  beforeVersion: current?.version ?? null,
                  afterVersion: next.version,
                  alertRevision: summary.alertRevision,
                  recordVersion: summary.recordVersion,
                  afterCompletion: after,
                },
              },
              { session },
            );
          await receipts.insertOne(
            { _id: operationId, ...key, requestHash: hash, summary, createdAt: now },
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
    } catch (e) {
      if (e instanceof AlertRuleError) throw new ClinicalError('INVALID_INPUT', e.message);
      if (e instanceof mongo.MongoServerError && e.code === 11000) {
        const k = e.keyPattern;
        if (
          k?.facilityId === 1 &&
          k?.actorAccountId === 1 &&
          k?.idempotencyKey === 1 &&
          Object.keys(k).length === 3
        ) {
          const receipt = await db
            .collection<Receipt>('patient_alert_requests')
            .findOne(key, { maxTimeMS: 2000 });
          if (receipt) return replay(receipt, hash, c);
          throw new ClinicalError(
            'CLINICAL_UNAVAILABLE',
            'Chưa đọc được kết quả; gửi lại nguyên key/body',
          );
        }
        if (k?.facilityId === 1 && k?.patientId === 1 && Object.keys(k).length === 2)
          throw new ClinicalError(
            'VERSION_CONFLICT',
            'Danh sách cảnh báo vừa được khởi tạo; đọc lại trước khi thử lại',
          );
      }
      throw e;
    }
  }
  async list(c: ClinicalContext, q: AlertListQuery): Promise<PatientAlertList> {
    const db = this.db(),
      scope = this.scope(c);
    return this.connection.transaction(
      async (session) => {
        const state = await readAlertSet(db, session, scope);
        const rows = await db
          .collection<PatientAlertDocument>('patient_alerts')
          .find(
            {
              ...scope,
              ...(q.view === 'active' ? { status: { $in: ['ACTIVE', 'VERIFIED'] } } : {}),
            },
            { session },
          )
          .sort({ updatedAt: -1, _id: -1 })
          .skip((q.page - 1) * q.limit)
          .limit(q.limit + 1)
          .toArray();
        for (const row of rows) await validateAlert(row, scope);
        return {
          patientId: c.visit.patientId,
          facilityId: c.actor.facilityId,
          alertRevision: state?.revision ?? 0,
          ...q,
          hasMore: rows.length > q.limit,
          items: rows.slice(0, q.limit).map(alertView),
        };
      },
      { readPreference: 'primary', readConcern: { level: 'snapshot' }, maxCommitTimeMS: 5000 },
    );
  }
  async history(
    c: ClinicalContext,
    alertId: string,
    page: number,
    limit: number,
  ): Promise<PatientAlertHistory> {
    const db = this.db(),
      scope = this.scope(c);
    return this.connection.transaction(
      async (session) => {
        await readAlertSet(db, session, scope);
        const alert = await db
          .collection<PatientAlertDocument>('patient_alerts')
          .findOne({ ...scope, _id: new Types.ObjectId(alertId) }, { session });
        if (!alert) throw new ClinicalError('ALERT_NOT_FOUND', 'Không tìm thấy cảnh báo');
        await validateAlert(alert, scope);
        const rows = await db
          .collection<Revision>('patient_alert_revisions')
          .find({ ...scope, alertId: alert._id }, { session })
          .sort({ version: -1 })
          .skip((page - 1) * limit)
          .limit(limit + 1)
          .toArray();
        for (const r of rows) {
          await validateAlert(r.snapshot, scope);
          try {
            for (const k of [
              '_id',
              'alertId',
              'actorAccountId',
              'actorStaffId',
              'performedInVisitId',
            ] as const)
              if (!(r[k] instanceof Types.ObjectId)) throw Error('id');
            if (
              !r.alertId.equals(alert._id) ||
              !r.snapshot._id.equals(alert._id) ||
              r.version !== r.snapshot.version ||
              !(r.createdAt instanceof Date) ||
              +r.createdAt !== +r.snapshot.updatedAt ||
              !['CREATE', 'UPDATE', 'VERIFY', 'RESOLVE', 'VOID'].includes(r.action)
            )
              throw Error('revision');
            if (r.action === 'CREATE') {
              if (r.reason !== null || r.version !== 0) throw Error('create');
            } else alertText(r.reason, 'reason', 5, 2000);
          } catch {
            throw new ClinicalError('ALERT_DATA_INCONSISTENT', 'Lịch sử cảnh báo không hợp lệ');
          }
        }
        if (page === 1 && (!rows.length || rows[0]!.version !== alert.version))
          throw new ClinicalError('ALERT_DATA_INCONSISTENT', 'Thiếu bản lịch sử mới nhất');
        return {
          alertId,
          currentVersion: alert.version,
          page,
          limit,
          hasMore: rows.length > limit,
          items: rows
            .slice(0, limit)
            .map((r) => ({
              id: r._id.toHexString(),
              alertId: r.alertId.toHexString(),
              version: r.version,
              action: r.action,
              reason: r.reason,
              actorAccountId: r.actorAccountId.toHexString(),
              actorStaffId: r.actorStaffId.toHexString(),
              performedInVisitId: r.performedInVisitId.toHexString(),
              createdAt: r.createdAt.toISOString(),
              snapshot: alertView(r.snapshot),
            })),
        };
      },
      { readPreference: 'primary', readConcern: { level: 'snapshot' }, maxCommitTimeMS: 5000 },
    );
  }
}
// SHMS Clinical Workspace B patch: 1ef178b997e526948b453e57febb5fc961d5dd8b
