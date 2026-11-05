
import { randomUUID } from 'node:crypto';
import { Types, mongo, type Connection } from 'mongoose';

import {
  JOURNEY_CONSUMER,
  journeyEventHash,
  type JourneyClinicalPlanApproved,
  type JourneyEventStep,
} from '@shms/clinical-events/journey';

import type {
  JourneyClinicalEventReceiverPort,
  JourneyClinicalReceiveResult,
} from '../../../application/ports/journey-clinical-event.port.js';

import {
  JourneyEventCollisionError,
} from '../../../application/ports/journey-clinical-event.port.js';

import {
  journeyBindingBlocker,
} from '../../../domain/journey/journey-clinical-binding.policy.js';


interface StoredInbox {
  eventId: string;
  consumerName: string;
  payloadHash: string;
  status: 'PROCESSED' | 'DEAD';
  lastError: string | null;
  [key: string]: unknown;
}


interface StoredJourneyEvidence {
  _id: Types.ObjectId;
  facilityId: Types.ObjectId;
  visitId: Types.ObjectId;
  patientId: Types.ObjectId;
  journeyRequestId: Types.ObjectId;
  planId: Types.ObjectId;
  eventId: string;
  payloadHash: string;
  clinicalVersion: 1;
  confirmedAt: Date;
  receivedAt: Date;
  approvedBy: Types.ObjectId;
  steps: JourneyEventStep[];
  status: 'RECEIVED_PENDING_CATALOG_VERIFICATION';
  version: 0;
}

function hex(value: unknown): string {
  return value instanceof Types.ObjectId
    ? value.toHexString()
    : '';
}

function replay(
  row: StoredInbox,
  hash: string,
): JourneyClinicalReceiveResult {
  if (row.payloadHash !== hash) {
    throw new JourneyEventCollisionError();
  }

  return {
    status: row.status,
    replayed: true,
    reason: row.lastError,
  };
}

/**
 * Receives only signed, validated S3 events.
 * Writes S2 Inbox + Journey evidence atomically.
 * Does not mutate Visit, Queue or Appointment.
 */
export class MongoJourneyClinicalEventReceiver
  implements JourneyClinicalEventReceiverPort {

  constructor(
    private readonly connection: Connection,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  private database() {
    const db = this.connection.db;

    if (!db || db.databaseName !== 'shms_access') {
      throw new Error('JOURNEY_INBOX_DB_UNAVAILABLE');
    }

    return db;
  }

  async apply(
    event: JourneyClinicalPlanApproved,
  ): Promise<JourneyClinicalReceiveResult> {
    const db = this.database();
    const payload = event.payload;
    const hash = journeyEventHash(event);

    const facilityId = new Types.ObjectId(payload.facilityId);
    const visitId = new Types.ObjectId(payload.visitId);

    const inbox = db.collection<StoredInbox>('inbox_events');

    const key = {
      eventId: event.eventId,
      consumerName: JOURNEY_CONSUMER,
    };

    const existing = await inbox.findOne(key);
    if (existing) return replay(existing, hash);

    try {
      return await this.connection.transaction(
        async session => {
          const previous = await inbox.findOne(key, { session });

          if (previous) return replay(previous, hash);

          const now = this.clock();

          // Shared S2 serialization guard.
          const guard = await db
            .collection('catalog_write_guards')
            .updateOne(
              { _id: facilityId },
              {
                $set: {
                  changeToken: randomUUID(),
                  updatedAt: now,
                },
              },
              { session },
            );

          if (guard.matchedCount !== 1) {
            throw new Error('MISSING_FACILITY_WRITE_GUARD');
          }

          const request = await db
            .collection('patient_journey_requests')
            .findOne(
              { facilityId, visitId },
              { session },
            );

          const visit = await db
            .collection('visits')
            .findOne(
              { _id: visitId, facilityId },
              { session },
            );

          let reason: string | null = null;

          if (!request || !visit) {
            reason = 'JOURNEY_REQUEST_OR_VISIT_NOT_FOUND';
          } else if (
            hex(request.patientId) !== payload.patientId ||
            hex(visit.patientId) !== payload.patientId ||
            request.serviceDate !== visit.serviceDate ||
            hex(request.visitId) !== payload.visitId
          ) {
            reason = 'JOURNEY_PATIENT_VISIT_MISMATCH';
          } else {
            const assignment =
              visit.assignment as
                | { specialtyId?: unknown }
                | undefined;

            reason = journeyBindingBlocker({
              facilityId: payload.facilityId,
              visitId: payload.visitId,
              patientId: payload.patientId,
              requestedSpecialtyIds: Array.isArray(
                request.requestedSpecialtyIds,
              )
                ? request.requestedSpecialtyIds.map(hex)
                : [],
              primarySpecialtyId: hex(
                request.primarySpecialtyId,
              ),
              requestStatus: String(request.status ?? ''),
              visitStatus: String(visit.status ?? ''),
              visitMode: String(visit.mode ?? ''),
              visitSpecialtyId: hex(
                assignment?.specialtyId,
              ),
              steps: payload.steps,
            });
          }

          const evidence = db.collection<StoredJourneyEvidence>(
            'journey_clinical_evidence',
          );

          if (!reason) {
            const duplicate = await evidence.findOne(
              { facilityId, visitId },
              { session },
            );

            if (duplicate) {
              // Never silently replace an approved clinical plan.
              reason = 'JOURNEY_PLAN_ALREADY_RECEIVED';
            }
          }

          if (!reason && request) {
            await evidence.insertOne(
              {
                _id: new Types.ObjectId(),
                facilityId,
                visitId,
                patientId: new Types.ObjectId(payload.patientId),
                journeyRequestId: request._id as Types.ObjectId,
                planId: new Types.ObjectId(payload.planId),
                eventId: event.eventId,
                payloadHash: hash,
                clinicalVersion: payload.clinicalVersion,
                confirmedAt: new Date(payload.confirmedAt),
                receivedAt: now,
                approvedBy: new Types.ObjectId(payload.approvedBy),
                steps: payload.steps.map(step => ({
                  ...step,
                  dependsOn: [...step.dependsOn],
                })),
                status:
                  'RECEIVED_PENDING_CATALOG_VERIFICATION',
                version: 0,
              },
              { session },
            );
          }

          const status = reason
            ? 'DEAD' as const
            : 'PROCESSED' as const;

          await inbox.insertOne(
            {
              _id: new Types.ObjectId(),
              ...key,
              facilityId,
              payloadHash: hash,
              eventType: event.eventType,
              schemaVersion: event.schemaVersion,
              producerService: event.producerService,
              correlationId: event.correlationId,
              status,
              attempts: 1,
              receivedAt: now,
              processedAt: reason ? null : now,
              nextAttemptAt: null,
              lastError: reason,
              createdAt: now,
              updatedAt: now,
              version: 0,
            },
            { session },
          );

          await db.collection('audit_events').insertOne(
            {
              _id: new Types.ObjectId(),
              facilityId,
              actorId: null,
              actorRoleSnapshot: 'SYSTEM',
              action: reason
                ? 'JOURNEY_CLINICAL_EVIDENCE_REJECTED'
                : 'JOURNEY_CLINICAL_EVIDENCE_RECEIVED',
              targetType: 'PATIENT_JOURNEY_REQUESTS',
              targetId: payload.visitId,
              outcome: reason ? 'FAILURE' : 'SUCCESS',
              reason,
              correlationId: event.correlationId,
              occurredAt: now,
              createdAt: now,
              metadata: {
                eventId: event.eventId,
                planId: payload.planId,
                clinicalVersion: payload.clinicalVersion,
              },
            },
            { session },
          );

          return {
            status,
            replayed: false,
            reason,
          };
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
        error.code === 11000
      ) {
        const winner = await inbox.findOne(key);

        if (winner) return replay(winner, hash);
      }

      // Infrastructure failures must be retried by RabbitMQ.
      throw error;
    }
  }
}
