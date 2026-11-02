import type { Connection } from 'mongoose';
function database(connection: Connection) {
  const db = connection.db; if (!db || db.databaseName !== 'shms_access') throw new Error('INBOX_DATABASE_UNAVAILABLE'); return db;
}
export async function initializeClinicalInbox(connection: Connection) {
  const db = database(connection);
  if (!(await db.listCollections({ name: 'inbox_events' }).toArray()).length) {
    try { await db.createCollection('inbox_events'); }
    catch (e) { if (!(e && typeof e === 'object' && 'code' in e && e.code === 48)) throw e; }
  }
  await db.collection('inbox_events').createIndex({ eventId: 1, consumerName: 1 }, { unique: true });
  await db.collection('inbox_events').createIndex({ status: 1, nextAttemptAt: 1, receivedAt: 1 });
  await db.collection('inbox_events').createIndex({ correlationId: 1 });
  await db.collection('inbox_events').createIndex({ producerService: 1, eventType: 1, receivedAt: -1 });
  await assertClinicalInbox(connection);
}
export async function assertClinicalInbox(connection: Connection) {
  const db = database(connection);
  const indexes = await db.collection('inbox_events').indexes();
  if (!indexes.some(i => i.unique === true && !i.sparse && !i.partialFilterExpression &&
      (!i.collation || i.collation.locale === 'simple') && JSON.stringify(i.key) === JSON.stringify({ eventId:1, consumerName:1 }))) {
    throw new Error('Chạy db:events:indexes của access-service');
  }
}
