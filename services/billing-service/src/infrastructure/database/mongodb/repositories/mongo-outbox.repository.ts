import { ObjectId, type Db } from 'mongodb';
import type { Outbox, OutboxQueue } from '../../../../application/ports/store.port.js';
import type { BillingDocument } from '../models/documents.js';
import { fromDocument } from '../mappers/bson.mapper.js';
export class MongoOutboxQueue implements OutboxQueue {
    constructor(private readonly db: Db) { }
    async claim(now: string, leaseUntil: string, leaseToken: string): Promise<Outbox | null> { const r = await this.db.collection<BillingDocument<'outbox_events'>>('outbox_events').findOneAndUpdate({ status: { $in: ['PENDING', 'FAILED'] }, nextAttemptAt: { $lte: new Date(now) }, $or: [{ leaseUntil: null }, { leaseUntil: { $lte: new Date(now) } }] }, { $set: { leaseUntil: new Date(leaseUntil), leaseToken, updatedAt: new Date(now) }, $inc: { attempts: 1, version: 1 } }, { sort: { nextAttemptAt: 1 }, returnDocument: 'after' }); return r ? fromDocument('outbox_events', r) : null; }
    async finish(row: Outbox, ok: boolean, now: string, next: string) { await this.db.collection<BillingDocument<'outbox_events'>>('outbox_events').updateOne({ _id: new ObjectId(row.id), facilityId: new ObjectId(row.facilityId), leaseToken: row.leaseToken }, { $set: { status: ok ? 'PUBLISHED' : row.attempts >= 20 ? 'DEAD' : 'FAILED', publishedAt: ok ? new Date(now) : null, nextAttemptAt: new Date(next), lastError: ok ? null : 'DELIVERY_FAILED', updatedAt: new Date(now), leaseUntil: null, leaseToken: null }, $inc: { version: 1 } }); }
}
