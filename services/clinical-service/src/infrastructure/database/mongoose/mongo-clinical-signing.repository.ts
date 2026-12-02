import { assertRoomWorkflowWritable } from './clinical-room-workflow-guard.js';
import { diagnosticDraftReview } from './diagnostic-draft-data.js';
import { pendingPrescriptionReview } from './prescription-draft-data.js';
import { storedDiagnoses } from '../../../domain/clinical-diagnosis.js';
import { validateAndMapLatestSignedVersion } from './clinical-signed-version-view.js';
import { readAlertSet, lockAlertSet, activeAlerts, alertReview } from './patient-alert-data.js';
import { createHash, randomUUID } from 'node:crypto';
import { Types, mongo, type Connection } from 'mongoose';
import { DRAFT_FIELDS } from '../../../domain/clinical-record.js';
import {
  evaluateSignReadiness,
  CLINICAL_SIGN_POLICY_VERSION,
} from '../../../domain/clinical-signing-policy.js';
import { ClinicalError } from '../../../application/errors/clinical.error.js';
import type { ClinicalContext } from '../../../application/ports/clinical-context.port.js';
import type {
  ClinicalSigningRepository,
  SignClinicalRecordCommand,
  SignClinicalRecordResult,
  ClinicalSignSummary,
  SignedClinicalVersionView,
} from '../../../application/ports/clinical-signing.repository.js';
import {
  ClinicalRecordModel,
  type ClinicalRecordDocument,
} from './models/clinical-record.model.js';
import {
  ClinicalRecordVersionModel,
  type ClinicalRecordVersionDocument,
} from './models/clinical-record-version.model.js';
import { loadObservations } from './clinical-observation-graph.js';
import { hashClinicalVersion } from './clinical-content-hash.js';
import {
    lockDiagnosticResults
} from './diagnostic-result-guard.js';
interface SignReceipt {
  _id: Types.ObjectId;
  facilityId: Types.ObjectId;
  actorAccountId: Types.ObjectId;
  idempotencyKey: string;
  requestHash: string;
  recordId: Types.ObjectId;
  summary: ClinicalSignSummary;
  createdAt: Date;
}

export class MongoClinicalSigningRepository implements ClinicalSigningRepository {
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

  private filter(context: ClinicalContext) {
    return {
      facilityId: new Types.ObjectId(context.actor.facilityId),
      visitId: new Types.ObjectId(context.visit.id),
    };
  }

  private async validateRecord(record: ClinicalRecordDocument, context: ClinicalContext) {
    if (record.patientId?.toHexString() !== context.visit.patientId) {
      throw new ClinicalError(
        'RECORD_DATA_INCONSISTENT',
        'Người bệnh trên phiếu không khớp lượt khám',
      );
    }
    try {
      storedDiagnoses(record.draftDiagnoses);
      await new ClinicalRecordModel(record).validate();
      // Validate the raw fields too; model defaults must not silently fill a signing snapshot.
      for (const field of DRAFT_FIELDS) {
        const value = record.draftContent[field];
        if (
          typeof value !== 'string' ||
          value.length > 4000 ||
          /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)
        )
          throw new Error('Invalid content');
      }
    } catch {
      throw new ClinicalError('RECORD_DATA_INCONSISTENT', 'Dữ liệu phiếu khám không hợp lệ');
    }
  }

  async previewDiagnostics(context: ClinicalContext, recordId: string) {
    return diagnosticDraftReview(this.db(), context, recordId);
  }
  async previewPrescription(context: ClinicalContext, recordId: string) {
    return pendingPrescriptionReview(this.db(), context, recordId);
  }
  async previewAlerts(context: ClinicalContext) {
    const db = this.db(),
      scope = {
        facilityId: new Types.ObjectId(context.actor.facilityId),
        patientId: new Types.ObjectId(context.visit.patientId),
      };
    return this.connection.transaction(
      async (session) => {
        const state = await readAlertSet(db, session, scope);
        return alertReview(scope, state?.revision ?? 0, await activeAlerts(db, session, scope));
      },
      { readPreference: 'primary', readConcern: { level: 'snapshot' }, maxCommitTimeMS: 5000 },
    );
  }
  private replay(
    receipt: SignReceipt,
    requestHash: string,
    context: ClinicalContext,
  ): SignClinicalRecordResult {
    if (receipt.requestHash !== requestHash)
      throw new ClinicalError('IDEMPOTENCY_CONFLICT', 'Key ký đã được dùng cho yêu cầu khác');
    if (
      receipt.summary.visitId !== context.visit.id ||
      receipt.summary.patientId !== context.visit.patientId
    ) {
      throw new ClinicalError(
        'RECORD_DATA_INCONSISTENT',
        'Kết quả ký trước không khớp ngữ cảnh lượt khám',
      );
    }
    return { summary: receipt.summary, replayed: true };
  }

  async sign(
    context: ClinicalContext,
    command: SignClinicalRecordCommand,
    correlationId: string,
  ): Promise<SignClinicalRecordResult> {
    const db = this.db(),
      filter = this.filter(context);
    const receiptFilter = {
      facilityId: filter.facilityId,
      actorAccountId: new Types.ObjectId(context.actor.accountId),
      idempotencyKey: command.idempotencyKey,
    };
    const requestHash = createHash('sha256')
      .update(
        JSON.stringify([
          'shms:clinical-sign-request:v1',
          context.visit.id,
          command.expectedVersion,
          command.expectedVisitVersion,
          command.confirmed,
          ...(command.expectedAlertRevision === undefined
            ? []
            : [['patient-alerts-v1', command.expectedAlertRevision]]),
        ]),
      )
      .digest('hex');

    try {
      return await this.connection.transaction(
        async (session) => {
           await lockDiagnosticResults(
                db,
                session,
                context.actor.facilityId,
                context.visit.id
            );
          const receipts = db.collection<SignReceipt>('clinical_sign_requests');
          const previous = await receipts.findOne(receiptFilter, { session });
          if (previous) return this.replay(previous, requestHash, context);
          if (command.expectedAlertRevision === undefined)
            throw new ClinicalError(
              'ALERT_REVIEW_REQUIRED',
              'Đọc sign-readiness và gửi expectedAlertRevision sau khi xem cảnh báo',
            );

          if (context.visit.status !== 'IN_EXAMINATION') {
            throw new ClinicalError(
              'INVALID_VISIT_STATE',
              'Lượt khám phải IN_EXAMINATION để tạo lần ký mới',
            );
          }
          if (context.visit.version !== command.expectedVisitVersion) {
            throw new ClinicalError(
              'VERSION_CONFLICT',
              'Lượt khám đã thay đổi; tải lại và kiểm tra trước khi ký',
            );
          }
          const records = db.collection<ClinicalRecordDocument>('clinical_records');
          const versions = db.collection<ClinicalRecordVersionDocument>(
            'clinical_record_versions',
          );
          const record = await records.findOne(filter, { session });
          if (!record) throw new ClinicalError('RECORD_NOT_FOUND', 'Chưa mở phiếu khám');
          await this.validateRecord(record, context);
          assertRoomWorkflowWritable(record,context);
          if (record.status === 'SIGNED' || record.status === 'AMENDED') {
            throw new ClinicalError(
              'INVALID_RECORD_STATE',
              'Phiếu đã ký; không được ký lại bằng một yêu cầu mới',
            );
          }
          if (record.version !== command.expectedVersion) {
            throw new ClinicalError(
              'VERSION_CONFLICT',
              'Phiếu đã được sửa; đọc lại nội dung trước khi ký',
            );
          }
          if (record.version >= 2147483647)
            throw new ClinicalError('VERSION_LIMIT_REACHED', 'Phiếu đã đạt giới hạn version');
          const prescriptionReview = await pendingPrescriptionReview(
            db,
            context,
            record._id.toHexString(),
            session,
          );
          const diagnosticReview = await diagnosticDraftReview(
            db,
            context,
            record._id.toHexString(),
            session,
          );
          const readiness = evaluateSignReadiness(
            record,
            context.visit,
            prescriptionReview,
            diagnosticReview,
          );
          if (!readiness.canSign) {
            throw new ClinicalError(
              'SIGNING_REQUIREMENTS_NOT_MET',
              'Phiếu chưa đủ điều kiện dữ liệu để ký',
              {
                missingFields: readiness.missingFields,
                blockers: readiness.blockers,
              },
            );
          }
          if (await versions.findOne({ clinicalRecordId: record._id }, { session })) {
            throw new ClinicalError(
              'RECORD_DATA_INCONSISTENT',
              'Phiếu chưa ký nhưng đã có snapshot; cần đối soát dữ liệu',
            );
          }

          const observations = await loadObservations(db, session, {
            facilityId: record.facilityId,
            visitId: record.visitId,
            patientId: record.patientId,
          });
          const now = this.clock(),
            operationId = new Types.ObjectId(),
            eventId = randomUUID();
          const alertScope = { facilityId: record.facilityId, patientId: record.patientId };
          const alertState = await lockAlertSet(db, session, alertScope, now);
          if (alertState.revision !== command.expectedAlertRevision)
            throw new ClinicalError(
              'ALERT_REVIEW_STALE',
              'Danh sách cảnh báo đã thay đổi; đọc lại trước khi ký',
            );
          const capturedAlerts = await activeAlerts(db, session, alertScope);
          const version: ClinicalRecordVersionDocument = {
            _id: new Types.ObjectId(),
            facilityId: filter.facilityId,
            clinicalRecordId: record._id,
            visitId: record.visitId,
            patientId: record.patientId,
            versionNumber: 1,
            contentSnapshot: { ...record.draftContent },
            diagnoses: storedDiagnoses(record.draftDiagnoses),
            snapshotSchemaVersion: 4,
            alertRevision: alertState.revision,
            alertSnapshot: capturedAlerts,
            observationSnapshot: observations.current,
            signedBy: new Types.ObjectId(context.actor.staffId),
            signedAt: now,
            createdAt: now,
            amendmentOfVersionId: null,
            amendmentReason: null,
            contentHash: '',
          };
          version.contentHash = hashClinicalVersion(version);
          await new ClinicalRecordVersionModel(version).validate();
          const signedRecord: ClinicalRecordDocument = {
            ...record,
            status: 'SIGNED',
            latestSignedVersionId: version._id,
            signedAt: now,
            signedBy: version.signedBy,
            updatedAt: now,
            version: record.version + 1,
          };
          await new ClinicalRecordModel(signedRecord).validate();
          const changed = await records.updateOne(
            {
              ...filter,
              _id: record._id,
              patientId: record.patientId,
              version: command.expectedVersion,
              status: 'IN_PROGRESS',
              latestSignedVersionId: null,
              signedAt: null,
              signedBy: null,
            },
            {
              $set: {
                status: 'SIGNED',
                latestSignedVersionId: version._id,
                signedAt: now,
                signedBy: version.signedBy,
                updatedAt: now,
              },
              $inc: { version: 1 },
            },
            { session },
          );
          if (changed.matchedCount !== 1 || changed.modifiedCount !== 1) {
            throw new ClinicalError(
              'VERSION_CONFLICT',
              'Phiếu vừa được cập nhật hoặc ký bởi yêu cầu khác',
            );
          }
          await versions.insertOne(version, { session });
          const summary: ClinicalSignSummary = {
            operationId: operationId.toHexString(),
            clinicalRecordId: record._id.toHexString(),
            visitId: context.visit.id,
            patientId: context.visit.patientId,
            signedVersionId: version._id.toHexString(),
            versionNumber: 1,
            recordVersion: signedRecord.version,
            visitVersionAtSign: context.visit.version,
            signedBy: context.actor.staffId,
            signedAt: now.toISOString(),
            eventId,
          };
          await db.collection('audit_events').insertOne(
            {
              _id: new Types.ObjectId(),
              facilityId: filter.facilityId,
              actorId: receiptFilter.actorAccountId,
              actorRoleSnapshot: 'DOCTOR',
              action: 'CLINICAL_RECORD_SIGNED',
              targetType: 'CLINICAL_RECORD',
              targetId: summary.clinicalRecordId,
              outcome: 'SUCCESS',
              reason: null,
              correlationId,
              occurredAt: now,
              createdAt: now,
              metadata: {
                staffId: context.actor.staffId,
                visitId: context.visit.id,
                beforeVersion: record.version,
                afterVersion: signedRecord.version,
                signedVersionId: summary.signedVersionId,
                signedVersionNumber: 1,
                visitVersionAtSign: context.visit.version,
                policyVersion: CLINICAL_SIGN_POLICY_VERSION,
                eventId,
              },
            },
            { session },
          );
          // An outbox record is not a RabbitMQ publish. A later publisher/consumer stage processes it.
          await db.collection('outbox_events').insertOne(
            {
              _id: new Types.ObjectId(),
              facilityId: filter.facilityId,
              createdAt: now,
              updatedAt: now,
              version: 0,
              eventId,
              aggregateType: 'CLINICAL_RECORD',
              aggregateId: summary.clinicalRecordId,
              eventType: 'ClinicalRecordSigned.v1',
              producerService: 'clinical-service',
              schemaVersion: 'v1',
              correlationId,
              occurredAt: now,
              status: 'PENDING',
              attempts: 0,
              nextAttemptAt: now,
              publishedAt: null,
              lastError: null,
              payload: {
                facilityId: context.actor.facilityId,
                visitId: context.visit.id,
                patientId: context.visit.patientId,
                clinicalRecordId: summary.clinicalRecordId,
                signedVersionId: summary.signedVersionId,
                signedVersionNumber: 1,
                recordVersion: signedRecord.version,
                doctorId: context.actor.staffId,
                actorAccountId: context.actor.accountId,
                signedAt: summary.signedAt,
                visitVersionAtSign: context.visit.version,
              },
            },
            { session },
          );
          await receipts.insertOne(
            {
              _id: operationId,
              ...receiptFilter,
              requestHash,
              recordId: record._id,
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
    } catch (error: unknown) {
      if (
        error instanceof mongo.MongoServerError &&
        error.code === 11000 &&
        error.keyPattern?.facilityId === 1 &&
        error.keyPattern?.actorAccountId === 1 &&
        error.keyPattern?.idempotencyKey === 1 &&
        Object.keys(error.keyPattern).length === 3
      ) {
        const receipt = await db
          .collection<SignReceipt>('clinical_sign_requests')
          .findOne(receiptFilter, { maxTimeMS: 2000 });
        if (receipt) return this.replay(receipt, requestHash, context);
        throw new ClinicalError(
          'CLINICAL_UNAVAILABLE',
          'Chưa đọc được kết quả ký; gửi lại cùng key và body',
        );
      }
      if (
        error instanceof mongo.MongoServerError &&
        error.code === 11000 &&
        error.keyPattern?.facilityId === 1 &&
        error.keyPattern?.patientId === 1 &&
        Object.keys(error.keyPattern).length === 2
      )
        throw new ClinicalError(
          'VERSION_CONFLICT',
          'Danh sách cảnh báo vừa được khởi tạo; đọc lại trước khi thử ký',
        );
      throw error;
    }
  }

  async findLatestSigned(context: ClinicalContext): Promise<SignedClinicalVersionView> {
    const db = this.db();
    const record = await db
      .collection<ClinicalRecordDocument>('clinical_records')
      .findOne(this.filter(context), { maxTimeMS: 2000 });
    if (!record) throw new ClinicalError('RECORD_NOT_FOUND', 'Chưa mở phiếu khám');
    await this.validateRecord(record, context);
    if (!record.latestSignedVersionId)
      throw new ClinicalError('SIGNED_VERSION_NOT_FOUND', 'Phiếu chưa có phiên bản đã ký');
    const version = await db
      .collection<ClinicalRecordVersionDocument>('clinical_record_versions')
      .findOne(
        {
          _id: record.latestSignedVersionId,
          facilityId: record.facilityId,
          clinicalRecordId: record._id,
          visitId: record.visitId,
          patientId: record.patientId,
        },
        { maxTimeMS: 2000 },
      );
    if (!version)
      throw new ClinicalError(
        'SIGNED_VERSION_INTEGRITY_ERROR',
        'Không tìm thấy snapshot đúng liên kết phiếu',
      );
    return validateAndMapLatestSignedVersion(version, record);
  }
}
// SHMS Clinical Pause Resume patch: v1
