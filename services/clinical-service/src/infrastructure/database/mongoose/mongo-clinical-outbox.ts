import { randomUUID } from 'node:crypto';
import { Types, type Connection } from 'mongoose';
import type {
  ClinicalOutbox,
  OutboxLease,
} from '../../../application/ports/clinical-outbox.port.js';
export class MongoClinicalOutbox implements ClinicalOutbox {
  constructor(
    private readonly connection: Connection,
    private readonly eventType:
      | 'ClinicalRecordSigned.v1'
      | 'DiagnosticOrderIssued.v1'
      | 'JourneyClinicalPlanApproved.v1' = 'ClinicalRecordSigned.v1',
  ) {}
  private collection() {
    const db = this.connection.db;
    if (!db || db.databaseName !== 'shms_clinical')
      throw new Error('OUTBOX_DATABASE_UNAVAILABLE');
    return db.collection('outbox_events');
  }
  async claim(): Promise<OutboxLease | null> {
    const token = randomUUID();
    const doc = await this.collection().findOneAndUpdate(
      {
        eventType: this.eventType,
        producerService: 'clinical-service',
        $or: [
          {
            status: { $in: ['PENDING', 'FAILED'] },
            $expr: { $lte: ['$nextAttemptAt', '$$NOW'] },
          },
          { status: 'PROCESSING', $expr: { $lte: ['$leaseUntil', '$$NOW'] } },
        ],
      },
      [
        {
          $set: {
            status: 'PROCESSING',
            leaseToken: token,
            leaseUntil: { $dateAdd: { startDate: '$$NOW', unit: 'second', amount: 60 } },
            attempts: { $add: ['$attempts', 1] },
            version: { $add: ['$version', 1] },
            updatedAt: '$$NOW',
          },
        },
      ],
      {
        sort: { createdAt: 1, _id: 1 },
        returnDocument: 'after',
        includeResultMetadata: false,
        maxTimeMS: 5000,
      },
    );
    if (!doc) return null;
    // Deliberately omit infrastructure fields from the integration event.
    const event = {
      eventId: doc.eventId,
      eventType: doc.eventType,
      schemaVersion: doc.schemaVersion,
      producerService: doc.producerService,
      aggregateType: doc.aggregateType,
      aggregateId: doc.aggregateId,
      correlationId: doc.correlationId,
      occurredAt: doc.occurredAt instanceof Date ? doc.occurredAt.toISOString() : null,
      payload: doc.payload,
    };
    // Corrupt legacy outbox rows are kept DEAD; never published to another facility.
    const consistent =
      Number.isSafeInteger(doc.attempts) &&
      doc.attempts >= 1 &&
      doc.facilityId instanceof Types.ObjectId &&
      doc.facilityId.toHexString() === doc.payload?.facilityId;
    return {
      id: doc._id.toHexString(),
      token,
      attempts: consistent ? doc.attempts : 1,
      event: consistent ? event : null,
    };
  }
  private ownership(lease: OutboxLease) {
    return {
      _id: new Types.ObjectId(lease.id),
      status: 'PROCESSING',
      leaseToken: lease.token,
      $expr: { $gt: ['$leaseUntil', '$$NOW'] },
    };
  }
  async published(lease: OutboxLease) {
    const r = await this.collection().updateOne(
      this.ownership(lease),
      [
        {
          $set: {
            status: 'PUBLISHED',
            publishedAt: '$$NOW',
            updatedAt: '$$NOW',
            lastError: null,
            leaseToken: null,
            leaseUntil: null,
            nextAttemptAt: '$$NOW',
            version: { $add: ['$version', 1] },
          },
        },
      ],
      { maxTimeMS: 5000 },
    );
    return r.modifiedCount === 1;
  }
  async failed(lease: OutboxLease, code: string, permanent: boolean) {
    const delaySeconds = Math.min(300, 5 * 2 ** Math.min(lease.attempts - 1, 6));
    const r = await this.collection().updateOne(
      this.ownership(lease),
      [
        {
          $set: {
            status: permanent ? 'DEAD' : 'FAILED',
            lastError: code,
            updatedAt: '$$NOW',
            leaseToken: null,
            leaseUntil: null,
            nextAttemptAt: permanent
              ? '$$NOW'
              : { $dateAdd: { startDate: '$$NOW', unit: 'second', amount: delaySeconds } },
            version: { $add: ['$version', 1] },
          },
        },
      ],
      { maxTimeMS: 5000 },
    );
    return r.modifiedCount === 1;
  }
}
