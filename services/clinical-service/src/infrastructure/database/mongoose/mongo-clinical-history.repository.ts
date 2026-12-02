import { Types, type Connection, type ClientSession, type mongo } from 'mongoose';
import type { ClinicalContext } from '../../../application/ports/clinical-context.port.js';
import type {
  ClinicalHistoryRepository,
  ClinicalHistoryQuery,
  ClinicalHistoryItem,
} from '../../../application/ports/clinical-history.repository.js';
import { ClinicalError } from '../../../application/errors/clinical.error.js';
import {
  ClinicalRecordModel,
  type ClinicalRecordDocument,
} from './models/clinical-record.model.js';
import type { ClinicalRecordVersionDocument } from './models/clinical-record-version.model.js';
import type { SignedClinicalVersionView } from '../../../application/ports/clinical-signing.repository.js';
import { validateAndMapLatestSignedVersion } from './clinical-signed-version-view.js';

export class MongoClinicalHistoryRepository implements ClinicalHistoryRepository {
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
  private scope(context: ClinicalContext): mongo.Filter<ClinicalRecordDocument> {
    if (
      context.actor.facilityId !== context.visit.facilityId ||
      context.actor.staffId !== context.visit.doctorId
    )
      throw new ClinicalError('VISIT_NOT_FOUND', 'Không tìm thấy lượt khám được phân công');
    if (!['IN_EXAMINATION', 'WAITING_RESULTS', 'CLINICALLY_COMPLETED', 'CLOSED'].includes(context.visit.status))
      throw new ClinicalError(
        'INVALID_VISIT_STATE',
        'Lượt khám chưa ở trạng thái cho phép xem bệnh sử',
      );
    return {
      facilityId: new Types.ObjectId(context.actor.facilityId),
      patientId: new Types.ObjectId(context.visit.patientId),
      visitId: { $ne: new Types.ObjectId(context.visit.id) },
      status: { $in: ['SIGNED', 'AMENDED'] },
    };
  }
  private async signed(
    record: ClinicalRecordDocument,
    context: ClinicalContext,
    session: ClientSession,
  ) {
    try {
      for (const field of [
        '_id',
        'facilityId',
        'patientId',
        'visitId',
        'latestSignedVersionId',
        'signedBy',
      ] as const)
        if (!(record[field] instanceof Types.ObjectId)) throw Error('Invalid raw record ID');
      if (
        !record.facilityId.equals(context.actor.facilityId) ||
        !record.patientId.equals(context.visit.patientId) ||
        record.visitId.equals(context.visit.id) ||
        !(record.signedAt instanceof Date) ||
        !Number.isSafeInteger(record.version)
      )
        throw Error('Invalid record scope');
      await new ClinicalRecordModel(record).validate();
    } catch {
      throw new ClinicalError(
        'RECORD_DATA_INCONSISTENT',
        'Phiếu lịch sử thiếu liên kết hoặc dữ liệu ký hợp lệ',
      );
    }
    const version = await this.db()
      .collection<ClinicalRecordVersionDocument>('clinical_record_versions')
      .findOne(
        {
          _id: record.latestSignedVersionId!,
          clinicalRecordId: record._id,
          facilityId: record.facilityId,
          patientId: record.patientId,
          visitId: record.visitId,
        },
        { session, maxTimeMS: 2000 },
      );
    if (!version)
      throw new ClinicalError(
        'SIGNED_VERSION_INTEGRITY_ERROR',
        'Thiếu snapshot đã ký đúng liên kết',
      );
    return validateAndMapLatestSignedVersion(version, record);
  }
  private async audit(
    context: ClinicalContext,
    action: 'LIST' | 'DETAIL',
    ids: string[],
    correlationId: string,
    session: ClientSession,
  ) {
    const now = this.clock();
    await this.db()
      .collection('audit_events')
      .insertOne(
        {
          _id: new Types.ObjectId(),
          facilityId: new Types.ObjectId(context.actor.facilityId),
          actorId: new Types.ObjectId(context.actor.accountId),
          actorRoleSnapshot: 'DOCTOR',
          action: `CLINICAL_HISTORY_${action}`,
          targetType: 'PATIENT',
          targetId: context.visit.patientId,
          outcome: 'SUCCESS',
          reason: 'Xem lịch sử phục vụ lượt khám được phân công',
          correlationId,
          occurredAt: now,
          createdAt: now,
          metadata: {
            contextVisitId: context.visit.id,
            staffId: context.actor.staffId,
            clinicalRecordIds: ids,
            returnedCount: ids.length,
          },
        },
        { session },
      );
  }
  private summary(v: SignedClinicalVersionView): ClinicalHistoryItem {
    return {
      clinicalRecordId: v.clinicalRecordId,
      visitId: v.visitId,
      signedVersionId: v.id,
      versionNumber: v.versionNumber,
      signedAt: v.signedAt,
      signedBy: v.signedBy,
      chiefComplaintSummary: v.contentSnapshot.chiefComplaint.slice(0, 200),
      assessmentSummary: v.contentSnapshot.assessment.slice(0, 300),
      snapshotSchemaVersion: v.snapshotSchemaVersion,
      observationCount: v.observationSnapshot?.length ?? null,
      alertCount: v.alertSnapshot?.length ?? null,
    };
  }
  async list(context: ClinicalContext, query: ClinicalHistoryQuery, correlationId: string) {
    const filter = this.scope(context);
    if (!Number.isSafeInteger(query.limit) || query.limit < 1 || query.limit > 50)
      throw new ClinicalError('INVALID_INPUT', 'limit phải từ 1 đến 50');
    if (query.after) {
      const date = new Date(query.after.signedAt),
        recordId = new Types.ObjectId(query.after.recordId);
      filter.$or = [{ signedAt: { $lt: date } }, { signedAt: date, _id: { $lt: recordId } }];
    }
    return this.connection.transaction(
      async (session) => {
        const records = await this.db()
          .collection<ClinicalRecordDocument>('clinical_records')
          .find(filter, { session, maxTimeMS: 3000 })
          .sort({ signedAt: -1, _id: -1 })
          .limit(query.limit + 1)
          .toArray();
        const selected = records.slice(0, query.limit),
          items: ClinicalHistoryItem[] = [];
        // Sequential operations inside the transaction; bounded to at most 50 records.
        for (const record of selected)
          items.push(this.summary(await this.signed(record, context, session)));
        await this.audit(
          context,
          'LIST',
          items.map((i) => i.clinicalRecordId),
          correlationId,
          session,
        );
        const last = items.at(-1);
        return {
          items,
          nextPosition:
            records.length > query.limit && last
              ? { signedAt: last.signedAt, recordId: last.clinicalRecordId }
              : null,
        };
      },
      {
        readPreference: 'primary',
        readConcern: { level: 'snapshot' },
        writeConcern: { w: 'majority' },
        maxCommitTimeMS: 5000,
      },
    );
  }
  async detail(context: ClinicalContext, recordId: string, correlationId: string) {
    const filter = { ...this.scope(context), _id: new Types.ObjectId(recordId) };
    return this.connection.transaction(
      async (session) => {
        const record = await this.db()
          .collection<ClinicalRecordDocument>('clinical_records')
          .findOne(filter, { session, maxTimeMS: 2000 });
        // Same response for another patient/facility, current visit, missing, or unsigned record.
        if (!record)
          throw new ClinicalError('RECORD_NOT_FOUND', 'Không tìm thấy phiếu lịch sử được phép xem');
        const result = await this.signed(record, context, session);
        await this.audit(context, 'DETAIL', [recordId], correlationId, session);
        return result;
      },
      {
        readPreference: 'primary',
        readConcern: { level: 'snapshot' },
        writeConcern: { w: 'majority' },
        maxCommitTimeMS: 5000,
      },
    );
  }
}
// SHMS Clinical Workspace B patch: 1ef178b997e526948b453e57febb5fc961d5dd8b
