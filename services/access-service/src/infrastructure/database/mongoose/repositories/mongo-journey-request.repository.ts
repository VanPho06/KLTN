import { randomUUID } from 'node:crypto';
import { Types, mongo, type Connection, type ClientSession } from 'mongoose';
import type { CatalogActor } from '../../../../application/ports/catalog-authorization.port.js';
import type {
  JourneyRequestRecord, JourneyRequestRepository, JourneyRegistrationScope, JourneyVisitContext,
} from '../../../../application/ports/journey-request.repository.js';
import { CatalogError } from '../../../../application/errors/catalog.error.js';
import { s2JourneyDatabase } from './journey-s2-read.shared.js';

interface StoredJourneyRequest {
  _id: Types.ObjectId;
  facilityId: Types.ObjectId;
  visitId: Types.ObjectId;
  patientId: Types.ObjectId;
  serviceDate: string;
  primarySpecialtyId: Types.ObjectId;
  requestedSpecialtyIds: Types.ObjectId[];
  notes: string;
  status: 'REQUESTED' | 'APPLIED';
  clinicalOrdersApproved: false;
  source: 'RECEPTION';
  requestHash: string;
  createdByAccountId: Types.ObjectId;
  createdByStaffId: Types.ObjectId;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}
const O = (id: string) => new Types.ObjectId(id);
function toView(row: StoredJourneyRequest): JourneyRequestRecord {
  return {
    id: row._id.toHexString(), facilityId: row.facilityId.toHexString(),
    visitId: row.visitId.toHexString(), patientId: row.patientId.toHexString(),
    serviceDate: row.serviceDate, primarySpecialtyId: row.primarySpecialtyId.toHexString(),
    requestedSpecialtyIds: row.requestedSpecialtyIds.map(x => x.toHexString()),
    notes: row.notes ?? '', status: row.status, clinicalOrdersApproved: row.clinicalOrdersApproved,
    source: row.source, requestHash: row.requestHash, version: row.version,
    createdAt: row.createdAt.toISOString(),
  };
}
export class MongoJourneyRequestRepository implements JourneyRequestRepository {
  constructor(private readonly connection: Connection, private readonly clock: () => Date = () => new Date()) {}
  async find(facilityId: string, visitId: string, doctorId?: string): Promise<JourneyRequestRecord | null> {
    if(doctorId && !await s2JourneyDatabase(this.connection).collection('visits').findOne({_id:O(visitId),facilityId:O(facilityId),'assignment.doctorId':O(doctorId)},{projection:{_id:1},maxTimeMS:2000})) return null;
    const row = await s2JourneyDatabase(this.connection).collection<StoredJourneyRequest>('patient_journey_requests')
      .findOne({ facilityId: O(facilityId), visitId: O(visitId) }, { maxTimeMS: 3000 });
    return row ? toView(row) : null;
  }
  async transaction<T>(actor: CatalogActor, work: (scope: JourneyRegistrationScope) => Promise<T>): Promise<T> {
    const db = s2JourneyDatabase(this.connection);
    const facilityId = O(actor.facilityId);
    try {
      return await this.connection.transaction(async (session: ClientSession) => {
        // This is the same write guard shared with Booking, Reception and Queue S2.
        const guard = await db.collection('catalog_write_guards').updateOne(
          { _id: facilityId },
          { $set: { changeToken: randomUUID(), updatedAt: this.clock() } }, { session });
        if (guard.matchedCount !== 1)
          throw new CatalogError('CATALOG_STORAGE_NOT_READY', 'Thiếu facility write guard');
        const facility = await db.collection('facilities').findOne({ _id: facilityId, status: 'ACTIVE' }, { session });
        if (!facility) throw new CatalogError('FACILITY_NOT_AVAILABLE', 'Cơ sở chưa hoạt động');

        const scope: JourneyRegistrationScope = {
          findVisit: async visitId => {
            const visit = await db.collection('visits').findOne({ _id: O(visitId), facilityId }, { session });
            if (!visit) return null;
            const assignment = visit.assignment as Record<string, unknown> | undefined;
            if (!(visit.patientId instanceof Types.ObjectId) ||
                !(assignment?.specialtyId instanceof Types.ObjectId) ||
                !(assignment.doctorId instanceof Types.ObjectId))
              throw new CatalogError('VISIT_DATA_INCONSISTENT', 'Visit thiếu dữ liệu định danh');
            return {
              id: visit._id.toHexString(), patientId: visit.patientId.toHexString(),
              serviceDate: String(visit.serviceDate), mode: String(visit.mode), status: String(visit.status),
              primarySpecialtyId: assignment.specialtyId.toHexString(),
              assignedDoctorId: assignment.doctorId.toHexString(),
              assignedRoomId: assignment.roomId instanceof Types.ObjectId ? assignment.roomId.toHexString() : null,
            };
          },
          findExisting: async visitId => {
            const doc = await db.collection<StoredJourneyRequest>('patient_journey_requests')
              .findOne({ facilityId, visitId: O(visitId) }, { session });
            return doc ? toView(doc) : null;
          },
          hasWaitingPrimaryQueue: async visit => {
            const q = await db.collection('queue_entries').findOne({
              facilityId, visitId: O(visit.id), status: 'WAITING', active: true,
              doctorId: O(visit.assignedDoctorId), roomId: O(visit.assignedRoomId!),
            }, { session });
            return Boolean(q);
          },
          findActiveSpecialtyIds: async ids => {
            const rows = await db.collection('specialties').find({
              facilityId, status: 'ACTIVE', _id: { $in: ids.map(O) },
            }, { session }).toArray();
            const departments = rows.map(row => row.departmentId)
              .filter((v): v is Types.ObjectId => v instanceof Types.ObjectId);
            const foundDepartments = await db.collection('departments').find({
              facilityId, status: 'ACTIVE', _id: { $in: departments },
            }, { session }).project({ _id: 1 }).toArray();
            const found = new Set(foundDepartments.map(row => row._id.toHexString()));
            return rows.filter(row => row.departmentId instanceof Types.ObjectId &&
              found.has(row.departmentId.toHexString())).map(row => row._id.toHexString());
          },
          insertAndAudit: async input => {
            const now = this.clock();
            const doc: StoredJourneyRequest = {
              _id: new Types.ObjectId(), facilityId, visitId: O(input.visit.id),
              patientId: O(input.visit.patientId), serviceDate: input.visit.serviceDate,
              primarySpecialtyId: O(input.visit.primarySpecialtyId),
              requestedSpecialtyIds: input.specialtyIds.map(O), notes: input.notes,
              status: 'REQUESTED', clinicalOrdersApproved: false, source: 'RECEPTION',
              requestHash: input.requestHash,
              createdByAccountId: O(actor.accountId), createdByStaffId: O(actor.staffId),
              version: 0, createdAt: now, updatedAt: now,
            };
            await db.collection<StoredJourneyRequest>('patient_journey_requests').insertOne(doc, { session });
            await db.collection('audit_events').insertOne({
              _id: new Types.ObjectId(), facilityId, actorId: O(actor.accountId),
              actorRoleSnapshot: 'STAFF', action: 'JOURNEY_REQUEST_REGISTERED',
              targetType: 'PATIENT_JOURNEY_REQUESTS', targetId: doc._id.toHexString(),
              outcome: 'SUCCESS', reason: null, correlationId: input.correlationId,
              occurredAt: now, createdAt: now,
              metadata: { staffId: actor.staffId, visitId: input.visit.id, specialtyCount: input.specialtyIds.length },
            }, { session });
            return toView(doc);
          },
        };
        return work(scope);
      }, { readPreference: 'primary', readConcern: { level: 'snapshot' },
        writeConcern: { w: 'majority' }, maxCommitTimeMS: 5000 });
    } catch (error: unknown) {
      if (error instanceof mongo.MongoServerError && error.code === 11000)
        throw new CatalogError('IDEMPOTENCY_CONFLICT', 'Visit đã có yêu cầu hành trình');
      throw error;
    }
  }
}
