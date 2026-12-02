import { wasPausedForResults } from './repositories/clinical-pause-evidence.js';
import { randomUUID } from 'node:crypto';
import { Types, mongo, type Connection } from 'mongoose';
import { CONSUMER_NAME, eventHash, type ClinicalRecordSigned } from '@shms/clinical-events';
import { ClinicalEventCollisionError, type ClinicalEventReceiver, type ClinicalEventResult } from '../../../application/ports/clinical-event-receiver.port.js';
import { clinicalCompletionBlocker } from '../../../domain/reception/clinical-completion.policy.js';
import { roomQueueId } from '../../../domain/queue/queue-entry.js';
import { QueueEntryModel, type QueueEntryRecord } from './models/queue-entry.model.js';
import { VisitModel } from './models/visit.model.js';
import type { VisitRecord } from './models/visit.model.js';

type StoredVisit = VisitRecord & {
  _id: Types.ObjectId;
};

interface Inbox {
  _id: Types.ObjectId; eventId: string; consumerName: string; payloadHash: string;
  status: 'PROCESSED' | 'DEAD'; lastError: string | null;
  facilityId: Types.ObjectId; eventType: string; schemaVersion: string; producerService: string;
  correlationId: string; attempts: number; receivedAt: Date; processedAt: Date | null;
  createdAt: Date; updatedAt: Date; version: number; nextAttemptAt: null;
  envelope: ClinicalRecordSigned; result: { visitVersionAfter: number; queueEntryId: string; queueCompleted: boolean } | null;
}
function ms(value: unknown) { return value instanceof Date ? value.getTime() : NaN; }
function replay(row: Inbox, hash: string): ClinicalEventResult {
  if (row.payloadHash !== hash) throw new ClinicalEventCollisionError();
  if (!['PROCESSED','DEAD'].includes(row.status)) throw new Error('INBOX_STATE_REQUIRES_REVIEW');
  return { status: row.status, replayed: true, reason: row.lastError };
}
export class MongoClinicalEventReceiver implements ClinicalEventReceiver {
  constructor(private readonly connection: Connection, private readonly clock: () => Date = () => new Date()) {}
  private db() {
    const db = this.connection.db; if (!db || db.databaseName !== 'shms_access') throw new Error('INBOX_DATABASE_UNAVAILABLE'); return db;
  }
  async apply(event: ClinicalRecordSigned): Promise<ClinicalEventResult> {
    const db = this.db(), hash = eventHash(event), p = event.payload;
    const facilityId = new Types.ObjectId(p.facilityId), visitId = new Types.ObjectId(p.visitId);
    const inbox = db.collection<Inbox>('inbox_events');
    const key = { eventId: event.eventId, consumerName: CONSUMER_NAME };
    try {
      return await this.connection.transaction(async session => {
        const previous = await inbox.findOne(key, { session }); if (previous) return replay(previous, hash);
        const now = this.clock(), signedAt = new Date(p.signedAt);
        // Same facility serialization guard as all S2 queue/visit mutations.
        const guard = await db.collection('catalog_write_guards').updateOne({ _id: facilityId },
          { $set: { changeToken: randomUUID(), updatedAt: now } }, { session });
        if (guard.matchedCount !== 1) throw new Error('MISSING_FACILITY_WRITE_GUARD');
        const visits = db.collection<StoredVisit>('visits'), entries = db.collection<QueueEntryRecord>('queue_entries');
        const visit = await visits.findOne({ _id: visitId, facilityId }, { session });
        let reason: string | null = null, entry: QueueEntryRecord | undefined;
        if (!visit) reason = 'VISIT_NOT_FOUND';
        if (visit) {
          try {
            await new VisitModel(visit).validate();
            if (!(visit.patientId instanceof Types.ObjectId) || !(visit.assignment?.doctorId instanceof Types.ObjectId) ||
                !(visit.assignment.roomId instanceof Types.ObjectId)) throw new Error('bad binding');
          } catch { reason = 'VISIT_DATA_INCONSISTENT'; }
        }
        if (visit && !reason) {
          const history = await entries.find({ facilityId, visitId }, { session }).sort({ createdAt: -1, _id: -1 }).limit(101).toArray();
          const relevant = history.filter(e => !['ABSENT','CANCELLED'].includes(e.status) || e.active || e.serving);
          // Older DONE entries are legitimate only when explicitly paused by S2.
          if (history.length > 100 || !relevant.length) reason = 'QUEUE_DATA_INCONSISTENT';
          else {
            entry = relevant[0];
            for(const old of relevant.slice(1)){
              if(!old.patientId.equals(visit.patientId)||!old.doctorId.equals(visit.assignment.doctorId)||!old.roomId.equals(visit.assignment.roomId!)||old.serviceDate!==visit.serviceDate||old.timeZone!==visit.timeZone||!await wasPausedForResults(db,session,old)){reason='QUEUE_DATA_INCONSISTENT';break;}
            }
          }
          if (entry) {
            try {
              await new QueueEntryModel(entry).validate();
              if (!entry.patientId.equals(visit.patientId) || !entry.doctorId.equals(visit.assignment.doctorId) ||
                  !entry.roomId.equals(visit.assignment.roomId!) || entry.queueId !== roomQueueId(entry.roomId.toHexString()) ||
                  entry.serviceDate !== visit.serviceDate || entry.timeZone !== visit.timeZone || entry.absentAt != null ||
                  !(entry.inServiceAt instanceof Date) || !(entry.checkedInAt instanceof Date) || !(entry.calledAt instanceof Date) ||
                  entry.inServiceAt < entry.calledAt || entry.calledAt < entry.checkedInAt) throw new Error('bad queue binding');
            } catch { reason = 'QUEUE_DATA_INCONSISTENT'; }
            if (!reason) reason = clinicalCompletionBlocker({
              mode: visit.mode, status: visit.status, version: visit.version, expectedVersion: p.visitVersionAtSign,
              patientMatches: visit.patientId.toHexString() === p.patientId,
              doctorMatches: visit.assignment.doctorId.toHexString() === p.doctorId,
              hasEndMarkers: visit.clinicallyCompletedAt != null || visit.closedAt != null || visit.cancelledAt != null || visit.cancelReason != null || visit.clinicalCompletion != null,
              checkedInAt: ms(visit.reception.checkedInAt), updatedAt: ms(visit.updatedAt), signedAt: ms(signedAt), receivedAt: ms(now),
              queueStatus: entry.status, queueVersion: entry.version, queueStartedAt: ms(entry.inServiceAt),
              queueCompletedAt: entry.completedAt === null ? null : ms(entry.completedAt),
            });
          }
        }
        let result: Inbox['result'] = null;
        if (!reason && visit && entry) {
          const completion = { eventId: event.eventId, clinicalRecordId: new Types.ObjectId(p.clinicalRecordId),
            signedVersionId: new Types.ObjectId(p.signedVersionId), doctorId: new Types.ObjectId(p.doctorId), signedAt, receivedAt: now };
          const nextVisit = { ...visit, status: 'CLINICALLY_COMPLETED' as const, clinicallyCompletedAt: signedAt,
            clinicalCompletion: completion, version: visit.version + 1, updatedAt: now };
          await new VisitModel(nextVisit).validate();
          const updated = await visits.updateOne({ _id: visitId, facilityId, status: 'IN_EXAMINATION', version: p.visitVersionAtSign },
            { $set: { status: nextVisit.status, clinicallyCompletedAt: signedAt, clinicalCompletion: completion, updatedAt: now }, $inc: { version: 1 } }, { session });
          if (updated.modifiedCount !== 1) throw new Error('VISIT_CONCURRENT_CHANGE');
          if (entry.status === 'IN_SERVICE') {
            const next = { ...entry, status: 'DONE' as const, active: false, serving: false, completedAt: signedAt, updatedAt: now, version: entry.version + 1 };
            await new QueueEntryModel(next).validate();
            const changed = await entries.updateOne({ _id: entry._id, facilityId, status:'IN_SERVICE', version:entry.version },
              { $set:{ status:'DONE', active:false, serving:false, completedAt:signedAt, updatedAt:now }, $inc:{ version:1 } }, { session });
            if (changed.modifiedCount !== 1) throw new Error('QUEUE_CONCURRENT_CHANGE');
            await db.collection('queue_events').insertOne({
              _id: new Types.ObjectId(), facilityId, queueEntryId: entry._id, eventType:'COMPLETED_BY_CLINICAL_SIGNATURE',
              actorId: null, occurredAt: signedAt, createdAt: now, reason: null,
              metadata: { eventId:event.eventId, correlationId:event.correlationId, producerService:event.producerService,
                signedBy:p.doctorId, actorAccountId:p.actorAccountId, beforeVersion:entry.version, afterVersion:next.version,
                visitStatusAfter:nextVisit.status, visitVersionAfter:nextVisit.version, completionScope:'CLINICAL_SIGNATURE' },
            }, { session });
          }
          result = { visitVersionAfter: nextVisit.version, queueEntryId: entry._id.toHexString(), queueCompleted: entry.status === 'IN_SERVICE' };
        } else if (!reason) throw new Error('INCOMPLETE_EVENT_DECISION');
        const status = reason ? 'DEAD' as const : 'PROCESSED' as const;
        await inbox.insertOne({ _id:new Types.ObjectId(), ...key, facilityId, payloadHash:hash,
          eventType:event.eventType, schemaVersion:event.schemaVersion, producerService:event.producerService, correlationId:event.correlationId,
          status, attempts:1, receivedAt:now, processedAt:reason?null:now, nextAttemptAt:null, lastError:reason,
          version:0, createdAt:now, updatedAt:now, envelope:event, result,
        }, { session });
        await db.collection('audit_events').insertOne({
          _id:new Types.ObjectId(), facilityId, actorId:null, actorRoleSnapshot:'SYSTEM',
          action:reason?'CLINICAL_COMPLETION_REJECTED':'VISIT_CLINICALLY_COMPLETED',targetType:'VISITS',targetId:p.visitId,
          outcome:reason?'FAILURE':'SUCCESS',reason,correlationId:event.correlationId,occurredAt:now,createdAt:now,
          metadata:{ eventId:event.eventId,producerService:event.producerService,signedVersionId:p.signedVersionId,
            signedBy:p.doctorId,actorAccountId:p.actorAccountId,visitVersionAtSign:p.visitVersionAtSign,...result },
        }, { session });
        return { status, replayed:false, reason };
      }, { readPreference:'primary',readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:5000 });
    } catch (error) {
      if (error instanceof mongo.MongoServerError && error.code === 11000 &&
          error.keyPattern?.eventId === 1 && error.keyPattern?.consumerName === 1 && Object.keys(error.keyPattern).length === 2) {
        const winner = await inbox.findOne(key, { maxTimeMS:5000 }); if (winner) return replay(winner,hash);
      }
      throw error;
    }
  }
}
// SHMS Clinical Pause Resume patch: v1
