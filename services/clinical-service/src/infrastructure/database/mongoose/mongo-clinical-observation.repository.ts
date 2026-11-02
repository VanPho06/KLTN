import { createHash } from 'node:crypto';
import { Types, mongo, type Connection } from 'mongoose';
import {
  MAX_VISIT_OBSERVATIONS,
  ObservationRuleError,
  observationValue,
  validateMeasurementTime,
} from '../../../domain/clinical-observation.js';
import { canEditDraft } from '../../../domain/clinical-record.js';
import type { ClinicalContext } from '../../../application/ports/clinical-context.port.js';
import type {
  ClinicalObservationRepository,
  ObservationCommand,
  ObservationResult,
  ObservationSummary,
  ObservationList,
} from '../../../application/ports/clinical-observation.repository.js';
import { ClinicalError } from '../../../application/errors/clinical.error.js';
import {
  ClinicalRecordModel,
  type ClinicalRecordDocument,
} from './models/clinical-record.model.js';
import type { ClinicalObservationDocument } from './models/clinical-observation.model.js';
import {
  loadObservations,
  observationView,
  validateObservation,
} from './clinical-observation-graph.js';
interface Receipt {
  _id: Types.ObjectId;
  facilityId: Types.ObjectId;
  actorAccountId: Types.ObjectId;
  idempotencyKey: string;
  requestHash: string;
  summary: ObservationSummary;
  createdAt: Date;
}
function requestHash(c: ClinicalContext, cmd: ObservationCommand) {
  const value = cmd.action !== 'VOID' ? (cmd.value as Record<string, unknown>) : null;
  return createHash('sha256')
    .update(
      JSON.stringify([
        'shms:observation-write:v1',
        c.visit.id,
        cmd.action,
        cmd.action === 'RECORD' ? cmd.observationType : cmd.targetId,
        cmd.expectedVersion,
        cmd.expectedVisitVersion,
        value
          ? Object.keys(value)
              .sort()
              .map((k) => [k, value[k]])
          : null,
        cmd.action !== 'VOID' ? cmd.measuredAt : null,
        cmd.action !== 'RECORD' ? cmd.reason : null,
      ]),
    )
    .digest('hex');
}
function replay(r: Receipt, hash: string, c: ClinicalContext): ObservationResult {
  if (r.requestHash !== hash)
    throw new ClinicalError('IDEMPOTENCY_CONFLICT', 'Key đã dùng cho một thao tác quan sát khác');
  const o = r.summary.observation;
  if (
    o.facilityId !== c.actor.facilityId ||
    o.visitId !== c.visit.id ||
    o.patientId !== c.visit.patientId
  )
    throw new ClinicalError('OBSERVATION_DATA_INCONSISTENT', 'Receipt không khớp ngữ cảnh');
  return { summary: r.summary, replayed: true };
}
export class MongoClinicalObservationRepository implements ClinicalObservationRepository {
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
      visitId: new Types.ObjectId(c.visit.id),
      patientId: new Types.ObjectId(c.visit.patientId),
    };
  }
  private async record(record: ClinicalRecordDocument | null, c: ClinicalContext) {
    if (!record)
      throw new ClinicalError('RECORD_NOT_FOUND', 'Hãy mở phiếu khám trước khi ghi quan sát');
    try {
      if (record.patientId.toHexString() !== c.visit.patientId) throw Error('patient');
      await new ClinicalRecordModel(record).validate();
    } catch {
      throw new ClinicalError('RECORD_DATA_INCONSISTENT', 'Dữ liệu phiếu không hợp lệ');
    }
    return record;
  }
  async write(
    c: ClinicalContext,
    cmd: ObservationCommand,
    correlationId: string,
  ): Promise<ObservationResult> {
    const db = this.db(),
      scope = this.scope(c),
      hash = requestHash(c, cmd);
    const key = {
      facilityId: scope.facilityId,
      actorAccountId: new Types.ObjectId(c.actor.accountId),
      idempotencyKey: cmd.idempotencyKey,
    };
    try {
      return await this.connection.transaction(
        async (session) => {
          const receipts = db.collection<Receipt>('clinical_observation_requests');
          const previous = await receipts.findOne(key, { session });
          if (previous) return replay(previous, hash, c);
          if (c.visit.status !== 'IN_EXAMINATION')
            throw new ClinicalError(
              'INVALID_VISIT_STATE',
              'Chỉ ghi quan sát khi lượt khám IN_EXAMINATION',
            );
          if (c.visit.version !== cmd.expectedVisitVersion)
            throw new ClinicalError('VERSION_CONFLICT', 'Lượt khám đã đổi; tải lại');
          const records = db.collection<ClinicalRecordDocument>('clinical_records');
          const current = await this.record(
            await records.findOne(
              { facilityId: scope.facilityId, visitId: scope.visitId },
              { session },
            ),
            c,
          );
          if (!canEditDraft(current.status))
            throw new ClinicalError(
              'INVALID_RECORD_STATE',
              'Phiếu đã ký; không sửa quan sát của bản đã ký',
            );
          if (current.version !== cmd.expectedVersion)
            throw new ClinicalError(
              'VERSION_CONFLICT',
              'Phiếu đã đổi; đọc lại trước khi ghi quan sát',
            );
          if (current.version >= 2147483647)
            throw new ClinicalError('VERSION_LIMIT_REACHED', 'Phiếu đã đạt giới hạn phiên bản');
          const graph = await loadObservations(db, session, scope);
          if (graph.rows.length >= MAX_VISIT_OBSERVATIONS)
            throw new ClinicalError(
              'OBSERVATION_LIMIT_REACHED',
              'Lượt khám đã đạt giới hạn 200 bản ghi quan sát và đính chính',
            );
          const target =
            cmd.action === 'RECORD'
              ? undefined
              : graph.rows.find((r) => r._id.toHexString() === cmd.targetId);
          if (cmd.action !== 'RECORD' && !target)
            throw new ClinicalError(
              'OBSERVATION_NOT_FOUND',
              'Không tìm thấy quan sát trong lượt khám',
            );
          if (
            target &&
            (graph.replaced.has(target._id.toHexString()) || target.status === 'ENTERED_IN_ERROR')
          )
            throw new ClinicalError(
              'OBSERVATION_NOT_CURRENT',
              'Quan sát đã được thay thế hoặc đánh dấu nhập nhầm',
            );
          const now = this.clock(),
            type = cmd.action === 'RECORD' ? cmd.observationType : target!.observationType;
          const measuredAt = cmd.action === 'VOID' ? target!.measuredAt : new Date(cmd.measuredAt);
          const value = observationValue(type, cmd.action === 'VOID' ? target!.value : cmd.value);
          validateMeasurementTime(measuredAt, now, c.visit.serviceDate, c.visit.timeZone);
          if (now < current.updatedAt || (target && now < target.createdAt))
            throw new ClinicalError(
              'OBSERVATION_DATA_INCONSISTENT',
              'Đồng hồ nhập liệu không nhất quán',
            );
          const observation: ClinicalObservationDocument = {
            _id: new Types.ObjectId(),
            ...scope,
            observationType: type,
            value,
            measuredAt,
            recordedBy: new Types.ObjectId(c.actor.staffId),
            status:
              cmd.action === 'RECORD'
                ? 'FINAL'
                : cmd.action === 'CORRECT'
                  ? 'CORRECTED'
                  : 'ENTERED_IN_ERROR',
            correctionOfId: target ? target._id : null,
            correctionReason: cmd.action === 'RECORD' ? null : cmd.reason,
            version: 0,
            createdAt: now,
            updatedAt: now,
          };
          await validateObservation(observation, scope);
          // Same record CAS as save/sign: concurrent observation and signature cannot both commit on the same version.
          const changed = await records.updateOne(
            {
              _id: current._id,
              facilityId: scope.facilityId,
              visitId: scope.visitId,
              patientId: scope.patientId,
              status: current.status,
              version: cmd.expectedVersion,
              latestSignedVersionId: null,
              signedAt: null,
              signedBy: null,
            },
            { $set: { updatedAt: now }, $inc: { version: 1 } },
            { session },
          );
          if (changed.modifiedCount !== 1)
            throw new ClinicalError(
              'VERSION_CONFLICT',
              'Phiếu đã được lưu hoặc ký bởi yêu cầu khác',
            );
          await db
            .collection<ClinicalObservationDocument>('clinical_observations')
            .insertOne(observation, { session });
          const operationId = new Types.ObjectId(),
            summary: ObservationSummary = {
              operationId: operationId.toHexString(),
              recordId: current._id.toHexString(),
              recordVersion: current.version + 1,
              visitVersionAtWrite: c.visit.version,
              observation: observationView(observation),
            };
          await db
            .collection('audit_events')
            .insertOne(
              {
                _id: new Types.ObjectId(),
                facilityId: scope.facilityId,
                actorId: key.actorAccountId,
                actorRoleSnapshot: 'DOCTOR',
                action:
                  cmd.action === 'RECORD'
                    ? 'CLINICAL_OBSERVATION_RECORDED'
                    : cmd.action === 'CORRECT'
                      ? 'CLINICAL_OBSERVATION_CORRECTED'
                      : 'CLINICAL_OBSERVATION_VOIDED',
                targetType: 'CLINICAL_OBSERVATION',
                targetId: observation._id.toHexString(),
                outcome: 'SUCCESS',
                reason: observation.correctionReason,
                correlationId,
                occurredAt: now,
                createdAt: now,
                metadata: {
                  staffId: c.actor.staffId,
                  visitId: c.visit.id,
                  clinicalRecordId: summary.recordId,
                  observationType: type,
                  correctionOfId: target ? target._id.toHexString() : null,
                  beforeVersion: current.version,
                  afterVersion: summary.recordVersion,
                  visitVersionAtWrite: c.visit.version,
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
    } catch (error) {
      if (error instanceof ObservationRuleError)
        throw new ClinicalError('INVALID_INPUT', error.message);
      if (error instanceof mongo.MongoServerError && error.code === 11000) {
        if (
          error.keyPattern?.facilityId === 1 &&
          error.keyPattern?.actorAccountId === 1 &&
          error.keyPattern?.idempotencyKey === 1 &&
          Object.keys(error.keyPattern).length === 3
        ) {
          const receipt = await db
            .collection<Receipt>('clinical_observation_requests')
            .findOne(key, { maxTimeMS: 2000 });
          if (receipt) return replay(receipt, hash, c);
          throw new ClinicalError(
            'CLINICAL_UNAVAILABLE',
            'Chưa đọc được kết quả; gửi lại cùng key/body',
          );
        }
        if (
          error.keyPattern?.facilityId === 1 &&
          error.keyPattern?.correctionOfId === 1 &&
          Object.keys(error.keyPattern).length === 2
        )
          throw new ClinicalError(
            'OBSERVATION_NOT_CURRENT',
            'Quan sát vừa được đính chính; đọc lại lịch sử',
          );
      }
      throw error;
    }
  }
  async list(c: ClinicalContext, view: 'current' | 'history'): Promise<ObservationList> {
    const db = this.db(),
      scope = this.scope(c);
    return this.connection.transaction(
      async (session) => {
        const record = await this.record(
          await db
            .collection<ClinicalRecordDocument>('clinical_records')
            .findOne({ facilityId: scope.facilityId, visitId: scope.visitId }, { session }),
          c,
        );
        const graph = await loadObservations(db, session, scope),
          current = new Set(graph.current.map((r) => r._id.toHexString()));
        return {
          recordId: record._id.toHexString(),
          recordVersion: record.version,
          visitVersion: c.visit.version,
          view,
          totalHistory: graph.rows.length,
          items: (view === 'current' ? graph.current : graph.rows).map((row) => ({
            ...observationView(row),
            isCurrent: current.has(row._id.toHexString()),
          })),
        };
      },
      { readPreference: 'primary', readConcern: { level: 'snapshot' }, maxCommitTimeMS: 5000 },
    );
  }
}
