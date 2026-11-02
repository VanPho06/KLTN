import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import mongoose, { Types } from 'mongoose';
import { isDiagnosticEventId, parseDiagnosticEvent } from '@shms/diagnostic-events';
import { requiredMongoUri } from '@shms/clinical-events/worker';
import { connectClinicalDatabase } from '../../infrastructure/database/mongoose/connection.js';
import { assertClinicalStorage } from '../../infrastructure/database/mongoose/clinical-storage.js';
async function main() {
  const uri = requiredMongoUri(process.env);
  const args = process.argv.slice(2).filter((v) => v !== '--'),
    [eventId, reason] = args;
  if (
    process.env.NODE_ENV === 'production' ||
    process.env.SHMS_EVENT_MAINTENANCE !== 'local-only'
  )
    throw new Error('LOCAL_ONLY');
  const url = new URL(uri);
  if (
    url.protocol !== 'mongodb:' ||
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  )
    throw new Error('LOCAL_MONGO_ONLY');
  if (
    args.length !== 2 ||
    !isDiagnosticEventId(eventId) ||
    !reason ||
    reason.length < 10 ||
    reason.length > 200 ||
    /[\u0000-\u001f\u007f]/.test(reason)
  )
    throw new Error('EXPECTED_EVENT_ID_AND_REASON');
  await connectClinicalDatabase(uri);
  await assertClinicalStorage(mongoose.connection);
  const db = mongoose.connection.db!;
  await mongoose.connection.transaction(
    async (session) => {
      const outbox = db.collection('outbox_events'),
        row = await outbox.findOne(
          {
            eventId,
            eventType: 'DiagnosticOrderIssued.v1',
            producerService: 'clinical-service',
          },
          { session },
        );
      if (
        !row ||
        !['PUBLISHED', 'FAILED', 'DEAD'].includes(row.status) ||
        !Number.isSafeInteger(row.version) ||
        row.version >= 2147483647
      )
        throw new Error('OUTBOX_NOT_REQUEUEABLE');
      parseDiagnosticEvent({
        eventId: row.eventId,
        eventType: row.eventType,
        schemaVersion: row.schemaVersion,
        producerService: row.producerService,
        aggregateType: row.aggregateType,
        aggregateId: row.aggregateId,
        correlationId: row.correlationId,
        occurredAt: row.occurredAt.toISOString(),
        payload: row.payload,
      });
      const now = new Date();
      const changed = await outbox.updateOne(
        { _id: row._id, status: row.status, version: row.version },
        {
          $set: {
            status: 'PENDING',
            attempts: 0,
            nextAttemptAt: now,
            publishedAt: null,
            lastError: null,
            leaseToken: null,
            leaseUntil: null,
            updatedAt: now,
          },
          $inc: { version: 1 },
        },
        { session },
      );
      if (changed.modifiedCount !== 1) throw new Error('OUTBOX_CONCURRENT_CHANGE');
      await db
        .collection('audit_events')
        .insertOne(
          {
            _id: new Types.ObjectId(),
            facilityId: row.facilityId,
            actorId: null,
            actorRoleSnapshot: 'SYSTEM',
            action: 'DIAGNOSTIC_EVENT_REQUEUED_LOCAL',
            targetType: 'OUTBOX_EVENTS',
            targetId: row._id.toHexString(),
            outcome: 'SUCCESS',
            reason,
            correlationId: randomUUID(),
            occurredAt: now,
            createdAt: now,
            metadata: {
              eventId,
              previousStatus: row.status,
              previousAttempts: row.attempts,
              previousPublishedAt: row.publishedAt ?? null,
            },
          },
          { session },
        );
    },
    {
      readPreference: 'primary',
      readConcern: { level: 'snapshot' },
      writeConcern: { w: 'majority' },
      maxCommitTimeMS: 5000,
    },
  );
  console.log('DIAGNOSTIC_EVENT_REQUEUED', { eventId });
}
main()
  .catch((e) => {
    console.error('LOCAL_REQUEUE_FAILED', {
      reason:
        e instanceof Error && /^[A-Z_]+$/.test(e.message)
          ? e.message
          : 'DATABASE_OR_CONTRACT_ERROR',
    });
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
