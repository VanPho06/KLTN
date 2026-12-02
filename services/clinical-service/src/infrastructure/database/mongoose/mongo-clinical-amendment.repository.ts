import { createHash } from 'node:crypto';
import { Types, mongo, type Connection, type ClientSession } from 'mongoose';
import { DRAFT_FIELDS } from '../../../domain/clinical-record.js';
import { storedDiagnoses, canonicalDiagnoses } from '../../../domain/clinical-diagnosis.js';
import type { ClinicalContext } from '../../../application/ports/clinical-context.port.js';
import type {
  ClinicalAmendmentRepository,
  AmendClinicalRecordCommand,
  ClinicalAmendmentSummary,
  ClinicalVersionsQuery,
  ClinicalVersionsView,
  ClinicalVersionDetail,
  ClinicalVersionSummary,
} from '../../../application/ports/clinical-amendment.repository.js';
import type { SignedClinicalVersionView } from '../../../application/ports/clinical-signing.repository.js';
import { ClinicalError } from '../../../application/errors/clinical.error.js';
import {
  ClinicalRecordModel,
  type ClinicalRecordDocument,
} from './models/clinical-record.model.js';
import {
  ClinicalRecordVersionModel,
  type ClinicalRecordVersionDocument,
} from './models/clinical-record-version.model.js';
import {
  validateAndMapLatestSignedVersion,
  validateAndMapHistoricalSignedVersion,
} from './clinical-signed-version-view.js';
import { hashClinicalVersion } from './clinical-content-hash.js';
import { amendObservations } from './clinical-amendment-observations.js';
import { mergeHistoricalAlertOverlay } from '../../../domain/clinical-amendment-corrections.js';
interface AmendmentReceipt {
  _id: Types.ObjectId;
  facilityId: Types.ObjectId;
  actorAccountId: Types.ObjectId;
  actorStaffId: Types.ObjectId;
  recordId: Types.ObjectId;
  visitId: Types.ObjectId;
  patientId: Types.ObjectId;
  idempotencyKey: string;
  requestHash: string;
  versionNumber: number;
  summary: ClinicalAmendmentSummary;
  createdAt: Date;
}
const tx = {
  readPreference: 'primary',
  readConcern: { level: 'snapshot' },
  writeConcern: { w: 'majority' },
  maxCommitTimeMS: 5000,
} as const;
function integrity(): never {
  throw new ClinicalError(
    'SIGNED_VERSION_INTEGRITY_ERROR',
    'Chuỗi phiên bản đã ký không nhất quán',
  );
}
export class MongoClinicalAmendmentRepository implements ClinicalAmendmentRepository {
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
  private snapshotFilter(r: ClinicalRecordDocument) {
    return {
      facilityId: r.facilityId,
      clinicalRecordId: r._id,
      visitId: r.visitId,
      patientId: r.patientId,
    };
  }
  private async record(c: ClinicalContext, session: ClientSession) {
    const r = await this.db()
      .collection<ClinicalRecordDocument>('clinical_records')
      .findOne(this.scope(c), { session, maxTimeMS: 2000 });
    if (!r) throw new ClinicalError('RECORD_NOT_FOUND', 'Chưa mở phiếu khám');
    try {
      for (const k of ['_id', 'facilityId', 'visitId', 'patientId'] as const)
        if (!(r[k] instanceof Types.ObjectId)) throw Error('Invalid ID');
      if (!r.patientId.equals(c.visit.patientId) || !Number.isSafeInteger(r.version))
        throw Error('Invalid scope/version');
      storedDiagnoses(r.draftDiagnoses);
      await new ClinicalRecordModel(r).validate();
    } catch {
      throw new ClinicalError('RECORD_DATA_INCONSISTENT', 'Phiếu không hợp lệ hoặc sai người bệnh');
    }
    if (!['SIGNED', 'AMENDED'].includes(r.status))
      throw new ClinicalError('INVALID_RECORD_STATE', 'Phiếu chưa ký; hãy dùng chức năng sửa nháp');
    return r;
  }
  private async current(r: ClinicalRecordDocument, session: ClientSession) {
    const v = await this.db()
      .collection<ClinicalRecordVersionDocument>('clinical_record_versions')
      .findOne(
        { ...this.snapshotFilter(r), _id: r.latestSignedVersionId! },
        { session, maxTimeMS: 2000 },
      );
    if (!v) integrity();
    await validateAndMapLatestSignedVersion(v, r);
    if (
      (r.status === 'SIGNED' && v.versionNumber !== 1) ||
      (r.status === 'AMENDED' && v.versionNumber < 2)
    )
      integrity();
    await this.parent(v, r, session);
    return v;
  }
  private async parent(
    v: ClinicalRecordVersionDocument,
    r: ClinicalRecordDocument,
    session: ClientSession,
  ) {
    if (v.versionNumber === 1) {
      if (v.amendmentOfVersionId !== null || v.amendmentReason !== null) integrity();
      return;
    }
    if (
      !(v.amendmentOfVersionId instanceof Types.ObjectId) ||
      typeof v.amendmentReason !== 'string' ||
      v.amendmentReason.trim().length < 3 ||
      v.amendmentReason.length > 2000
    )
      integrity();
    const previous = await this.db()
      .collection<ClinicalRecordVersionDocument>('clinical_record_versions')
      .findOne(
        {
          ...this.snapshotFilter(r),
          _id: v.amendmentOfVersionId,
          versionNumber: v.versionNumber - 1,
        },
        { session, maxTimeMS: 2000 },
      );
    if (!previous) integrity();
    await validateAndMapHistoricalSignedVersion(previous, r);
    if (previous.signedAt > v.signedAt) integrity();
  }
  private async checkedVersion(
    v: ClinicalRecordVersionDocument,
    r: ClinicalRecordDocument,
    current: ClinicalRecordVersionDocument,
    session: ClientSession,
  ): Promise<SignedClinicalVersionView> {
    if (v.versionNumber > current.versionNumber || v.signedAt > current.signedAt) integrity();
    const mapped = v._id.equals(current._id)
      ? await validateAndMapLatestSignedVersion(v, r)
      : await validateAndMapHistoricalSignedVersion(v, r);
    await this.parent(v, r, session);
    return mapped;
  }
  private async audit(
    c: ClinicalContext,
    r: ClinicalRecordDocument,
    action: string,
    metadata: Record<string, unknown>,
    reason: string | null,
    correlationId: string,
    session: ClientSession,
  ) {
    const now = this.clock();
    await this.db()
      .collection('audit_events')
      .insertOne(
        {
          _id: new Types.ObjectId(),
          facilityId: r.facilityId,
          actorId: new Types.ObjectId(c.actor.accountId),
          actorRoleSnapshot: 'DOCTOR',
          action,
          targetType: 'CLINICAL_RECORD',
          targetId: r._id.toHexString(),
          outcome: 'SUCCESS',
          reason,
          correlationId,
          occurredAt: now,
          createdAt: now,
          metadata: { visitId: c.visit.id, staffId: c.actor.staffId, ...metadata },
        },
        { session },
      );
  }
  async versions(
    c: ClinicalContext,
    q: ClinicalVersionsQuery,
    correlationId: string,
  ): Promise<ClinicalVersionsView> {
    this.scope(c);
    return this.connection.transaction(async (session) => {
      const r = await this.record(c, session),
        latest = await this.current(r, session);
      const rows = await this.db()
        .collection<ClinicalRecordVersionDocument>('clinical_record_versions')
        .find(this.snapshotFilter(r), { session, maxTimeMS: 2000 })
        .sort({ versionNumber: -1 })
        .skip((q.page - 1) * q.limit)
        .limit(q.limit + 1)
        .toArray();
      const items: ClinicalVersionSummary[] = [];
      for (const row of rows.slice(0, q.limit)) {
        const v = await this.checkedVersion(row, r, latest, session);
        items.push({
          signedVersionId: v.id,
          versionNumber: v.versionNumber,
          snapshotSchemaVersion: v.snapshotSchemaVersion,
          signedBy: v.signedBy,
          signedAt: v.signedAt,
          amendmentOfVersionId: v.amendmentOfVersionId,
          amendmentReason: v.amendmentReason,
          contentHash: v.contentHash,
          isCurrent: v.id === latest._id.toHexString(),
        });
      }
      await this.audit(
        c,
        r,
        'CLINICAL_VERSIONS_LIST',
        { versionIds: items.map((v) => v.signedVersionId), page: q.page, limit: q.limit },
        null,
        correlationId,
        session,
      );
      return {
        clinicalRecordId: r._id.toHexString(),
        visitId: c.visit.id,
        patientId: c.visit.patientId,
        facilityId: c.actor.facilityId,
        recordVersion: r.version,
        visitVersion: c.visit.version,
        latestSignedVersionId: latest._id.toHexString(),
        items,
        pagination: { page: q.page, limit: q.limit, hasMore: rows.length > q.limit },
      };
    }, tx);
  }
  async version(
    c: ClinicalContext,
    versionId: string,
    correlationId: string,
  ): Promise<ClinicalVersionDetail> {
    this.scope(c);
    return this.connection.transaction(async (session) => {
      const r = await this.record(c, session);
      const selected = await this.db()
        .collection<ClinicalRecordVersionDocument>('clinical_record_versions')
        .findOne(
          { ...this.snapshotFilter(r), _id: new Types.ObjectId(versionId) },
          { session, maxTimeMS: 2000 },
        );
      if (!selected)
        throw new ClinicalError(
          'SIGNED_VERSION_NOT_FOUND',
          'Không tìm thấy phiên bản của phiếu này',
        );
      const latest = await this.current(r, session),
        signedVersion = await this.checkedVersion(selected, r, latest, session);
      await this.audit(
        c,
        r,
        'CLINICAL_VERSION_DETAIL',
        { signedVersionId: versionId },
        null,
        correlationId,
        session,
      );
      return {
        recordVersion: r.version,
        visitVersion: c.visit.version,
        latestSignedVersionId: latest._id.toHexString(),
        isCurrent: selected._id.equals(latest._id),
        signedVersion,
      };
    }, tx);
  }
  private replay(receipt: AmendmentReceipt, hash: string, c: ClinicalContext) {
    if (receipt.requestHash !== hash)
      throw new ClinicalError('IDEMPOTENCY_CONFLICT', 'Key đã dùng cho yêu cầu khác');
    try {
      const s = receipt.summary;
      for (const id of [
        '_id',
        'facilityId',
        'actorAccountId',
        'actorStaffId',
        'recordId',
        'visitId',
        'patientId',
      ] as const)
        if (!(receipt[id] instanceof Types.ObjectId)) throw Error('Invalid ID');
      for (const id of [
        s.operationId,
        s.clinicalRecordId,
        s.visitId,
        s.patientId,
        s.facilityId,
        s.previousSignedVersionId,
        s.signedVersionId,
        s.amendedBy,
      ])
        if (typeof id !== 'string' || !/^[a-f0-9]{24}$/.test(id)) throw Error('Invalid DTO ID');
      if (
        !receipt.facilityId.equals(c.actor.facilityId) ||
        !receipt.actorAccountId.equals(c.actor.accountId) ||
        !receipt.actorStaffId.equals(c.actor.staffId) ||
        !receipt.visitId.equals(c.visit.id) ||
        !receipt.patientId.equals(c.visit.patientId) ||
        !receipt.recordId.equals(s.clinicalRecordId) ||
        !receipt._id.equals(s.operationId) ||
        s.facilityId !== c.actor.facilityId ||
        s.visitId !== c.visit.id ||
        s.patientId !== c.visit.patientId ||
        s.amendedBy !== c.actor.staffId ||
        s.signedVersionId === s.previousSignedVersionId ||
        !Number.isSafeInteger(s.recordVersion) ||
        s.recordVersion < 1 ||
        s.recordVersion > 2147483647 ||
        !Number.isSafeInteger(s.versionNumber) ||
        s.versionNumber < 2 ||
        s.versionNumber > 2147483647 ||
        receipt.versionNumber !== s.versionNumber ||
        !Number.isSafeInteger(s.visitVersionAtAmendment) ||
        s.visitVersionAtAmendment < 0 ||
        s.visitVersionAtAmendment > 2147483647 ||
        !(receipt.createdAt instanceof Date) ||
        !Number.isFinite(receipt.createdAt.getTime()) ||
        s.amendedAt !== receipt.createdAt.toISOString() ||
        typeof s.amendmentReason !== 'string' ||
        s.amendmentReason.trim().length < 3 ||
        s.amendmentReason.length > 2000
      )
        throw Error('Invalid receipt');
      return { summary: s, replayed: true };
    } catch {
      throw new ClinicalError('RECORD_DATA_INCONSISTENT', 'Receipt đính chính không hợp lệ');
    }
  }
  async amend(c: ClinicalContext, command: AmendClinicalRecordCommand, correlationId: string) {
    const db = this.db(),
      filter = this.scope(c),
      diagnoses = storedDiagnoses(command.diagnoses);
    const receiptFilter = {
      facilityId: filter.facilityId,
      actorAccountId: new Types.ObjectId(c.actor.accountId),
      idempotencyKey: command.idempotencyKey,
    };
    const hash = createHash('sha256')
      .update(
        JSON.stringify([
          'shms:clinical-amendment:v1',
          c.visit.id,
          command.expectedVersion,
          command.expectedVisitVersion,
          command.expectedSignedVersionId,
          DRAFT_FIELDS.map((f) => command.contentSnapshot[f]),
          canonicalDiagnoses(diagnoses),
          command.amendmentReason,
          command.confirmed,
          ...((command.observationCorrections?.length || command.historicalAlertCorrections?.length) ? ['shms:amendment-structured:v1',command.observationCorrections ?? [],command.historicalAlertCorrections ?? []] : []),
        ]),
      )
      .digest('hex');
    try {
      return await this.connection.transaction(async (session) => {
        const receipts = db.collection<AmendmentReceipt>('clinical_amendment_requests');
        const prior = await receipts.findOne(receiptFilter, { session });
        if (prior) return this.replay(prior, hash, c);
        if (!['CLINICALLY_COMPLETED', 'CLOSED'].includes(c.visit.status))
          throw new ClinicalError(
            'INVALID_VISIT_STATE',
            'Đính chính mới chỉ thực hiện sau khi S2 xác nhận hoàn tất lâm sàng/đóng lượt',
          );
        if (c.visit.version !== command.expectedVisitVersion)
          throw new ClinicalError(
            'VERSION_CONFLICT',
            'Lượt khám đã thay đổi; tải lại và đối chiếu',
          );
        const r = await this.record(c, session);
        if (
          r.version !== command.expectedVersion ||
          !r.latestSignedVersionId?.equals(command.expectedSignedVersionId)
        )
          throw new ClinicalError(
            'VERSION_CONFLICT',
            'Phiếu/bản ký mới nhất đã thay đổi; tải lại và đối chiếu',
          );
        const previous = await this.current(r, session);
        if (previous.snapshotSchemaVersion !== 4)
          throw new ClinicalError(
            'AMENDMENT_REQUIRES_V4',
            'Bước S3.9 chỉ đính chính bản ký v4; bản cũ giữ nguyên để đọc',
          );
        if (r.version >= 2147483647 || previous.versionNumber >= 2147483647)
          throw new ClinicalError('VERSION_LIMIT_REACHED', 'Đã đạt giới hạn version');
        if (
          JSON.stringify(DRAFT_FIELDS.map((f) => previous.contentSnapshot[f])) ===
            JSON.stringify(DRAFT_FIELDS.map((f) => command.contentSnapshot[f])) &&
          JSON.stringify(canonicalDiagnoses(previous.diagnoses)) ===
            JSON.stringify(canonicalDiagnoses(diagnoses)) &&
          !command.observationCorrections?.length && !command.historicalAlertCorrections?.length
        )
          throw new ClinicalError('AMENDMENT_NO_CHANGE', 'Nội dung và chẩn đoán chưa thay đổi');
        const now = this.clock();
        if (!Number.isFinite(now.getTime()) || now < previous.signedAt)
          throw new ClinicalError(
            'CLINICAL_UNAVAILABLE',
            'Đồng hồ hệ thống chưa phù hợp với bản ký trước',
          );
        // Structured observation changes are append-only and committed with the new signed version.
        if(now<r.updatedAt)throw new ClinicalError('VERSION_CONFLICT','Mốc cập nhật phiếu không nhất quán');
        const observationSnapshot=await amendObservations(db,session,c,previous.observationSnapshot!,command.observationCorrections??[],now);
        let historicalAlertOverlay=previous.historicalAlertOverlay;
        if(command.historicalAlertCorrections?.length){
          try{historicalAlertOverlay=mergeHistoricalAlertOverlay(historicalAlertOverlay??[],command.historicalAlertCorrections,previous.alertSnapshot!.map(a=>a._id.toHexString()),c.actor.staffId,now);}
          catch(e){throw new ClinicalError('INVALID_INPUT',e instanceof Error?e.message:'Đính chính cảnh báo không hợp lệ');}
        }
        // Preserve original alert snapshot/revision; explicit historical overlay is separately hashed.

        const snapshot: ClinicalRecordVersionDocument = {
          ...previous,
          _id: new Types.ObjectId(),
          versionNumber: previous.versionNumber + 1,
          contentSnapshot: command.contentSnapshot,
          diagnoses,
          observationSnapshot,
          ...(historicalAlertOverlay!==undefined?{historicalAlertOverlay}:{}),
          signedBy: new Types.ObjectId(c.actor.staffId),
          signedAt: now,
          createdAt: now,
          amendmentOfVersionId: previous._id,
          amendmentReason: command.amendmentReason,
          contentHash: '',
        };
        snapshot.contentHash = hashClinicalVersion(snapshot);
        await new ClinicalRecordVersionModel(snapshot).validate();
        const next = {
          ...r,
          status: 'AMENDED' as const,
          draftContent: snapshot.contentSnapshot,
          draftDiagnoses: diagnoses,
          version: r.version + 1,
          latestSignedVersionId: snapshot._id,
          signedBy: snapshot.signedBy,
          signedAt: now,
          updatedAt: now,
        };
        await new ClinicalRecordModel(next).validate();
        const update = await db
          .collection<ClinicalRecordDocument>('clinical_records')
          .updateOne(
            {
              ...filter,
              _id: r._id,
              patientId: r.patientId,
              version: command.expectedVersion,
              status: r.status,
              latestSignedVersionId: previous._id,
              signedBy: r.signedBy,
              signedAt: r.signedAt,
            },
            {
              $set: {
                status: next.status,
                draftContent: next.draftContent,
                draftDiagnoses: next.draftDiagnoses,
                latestSignedVersionId: snapshot._id,
                signedBy: snapshot.signedBy,
                signedAt: now,
                updatedAt: now,
              },
              $inc: { version: 1 },
            },
            { session },
          );
        if (update.matchedCount !== 1 || update.modifiedCount !== 1)
          throw new ClinicalError('VERSION_CONFLICT', 'Phiếu vừa được thay đổi bởi yêu cầu khác');
        await db
          .collection<ClinicalRecordVersionDocument>('clinical_record_versions')
          .insertOne(snapshot, { session });
        const operationId = new Types.ObjectId();
        const summary: ClinicalAmendmentSummary = {
          operationId: operationId.toHexString(),
          clinicalRecordId: r._id.toHexString(),
          visitId: c.visit.id,
          patientId: c.visit.patientId,
          facilityId: c.actor.facilityId,
          previousSignedVersionId: previous._id.toHexString(),
          signedVersionId: snapshot._id.toHexString(),
          versionNumber: snapshot.versionNumber,
          recordVersion: next.version,
          visitVersionAtAmendment: c.visit.version,
          amendedBy: c.actor.staffId,
          amendedAt: now.toISOString(),
          amendmentReason: command.amendmentReason,
        };
        await this.audit(
          c,
          r,
          'CLINICAL_RECORD_AMENDED',
          {
            operationId: summary.operationId,
            previousSignedVersionId: summary.previousSignedVersionId,
            signedVersionId: summary.signedVersionId,
            versionNumber: summary.versionNumber,
            beforeVersion: r.version,
            afterVersion: next.version,
            previousContentHash: previous.contentHash,
            contentHash: snapshot.contentHash,
            observationCorrectionTargets: (command.observationCorrections??[]).map(x=>({id:x.targetId,action:x.action})),
            historicalAlertCorrectionTargets: (command.historicalAlertCorrections??[]).map(x=>({id:x.targetId,action:x.action})),
          },
          command.amendmentReason,
          correlationId,
          session,
        );
        await receipts.insertOne(
          {
            _id: operationId,
            ...receiptFilter,
            actorStaffId: new Types.ObjectId(c.actor.staffId),
            recordId: r._id,
            visitId: r.visitId,
            patientId: r.patientId,
            requestHash: hash,
            versionNumber: summary.versionNumber,
            summary,
            createdAt: now,
          },
          { session },
        );
        // No ClinicalRecordSigned event: the visit was already completed; no new completion/charge.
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
        const prior = await db
          .collection<AmendmentReceipt>('clinical_amendment_requests')
          .findOne(receiptFilter, { maxTimeMS: 2000 });
        if (prior) return this.replay(prior, hash, c);
        throw new ClinicalError(
          'CLINICAL_UNAVAILABLE',
          'Chưa đọc được kết quả; gửi lại cùng key/body',
        );
      }
      throw e;
    }
  }
}
// SHMS Clinical Workspace B patch: 1ef178b997e526948b453e57febb5fc961d5dd8b
