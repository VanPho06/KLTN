/**
 * Shared S2-owned Journey Mongo read primitives.
 * Infra ONLY: no cross-microservice collections, no HTTP, no solver.
 * Keep session supplied by the calling repository; never start a second transaction.
 */
import { Types, type ClientSession, type Connection } from 'mongoose';
import { CatalogError } from '../../../../application/errors/catalog.error.js';
import type { QueueEntryRecord } from '../models/queue-entry.model.js';

export interface StoredJourneyCore {
  _id: Types.ObjectId;
  facilityId: Types.ObjectId;
  visitId: Types.ObjectId;
  serviceDate: string;
  status: string;
  primarySpecialtyId: Types.ObjectId;
  requestedSpecialtyIds: Types.ObjectId[];
  version: number;
}

export const journeyHex = (value: Types.ObjectId): string => value.toHexString();

export function requiredJourneyObjectId(value: unknown, field: string): Types.ObjectId {
  if (!(value instanceof Types.ObjectId))
    throw new CatalogError('VISIT_DATA_INCONSISTENT', `Thiếu ObjectId ${field}`);
  return value;
}

export function s2JourneyDatabase(connection: Connection): NonNullable<Connection['db']> {
  const db = connection.db;
  if (!db || db.databaseName !== 'shms_access')
    throw new CatalogError('CATALOG_STORAGE_NOT_READY', 'Journey chỉ được truy cập database shms_access');
  return db;
}

/**
 * D2 and D3.4a both need a bounded, same-day queue read. Keep their existing
 * sort orders and independent limits to preserve API behavior.
 */
export async function readJourneyQueueDay(
  db: NonNullable<Connection['db']>,
  session: ClientSession,
  facilityId: Types.ObjectId,
  serviceDate: string,
  maxRows: number,
  sortBy: 'ticket' | 'id',
): Promise<QueueEntryRecord[]> {
  const sort = sortBy === 'ticket' ? { ticketNumber: 1 as const, _id: 1 as const } : { _id: 1 as const };
  const rows = await db.collection<QueueEntryRecord>('queue_entries')
    .find({ facilityId, serviceDate }, { session })
    .sort(sort)
    .limit(maxRows + 1)
    .toArray();
  if (rows.length > maxRows)
    throw new CatalogError('CATALOG_STORAGE_NOT_READY', 'Quá giới hạn snapshot Queue của Journey');
  return rows;
}

export function projectJourneyQueue(row: QueueEntryRecord) {
  return {
    id: journeyHex(row._id),
    visitId: journeyHex(row.visitId),
    roomId: journeyHex(row.roomId),
    doctorId: journeyHex(row.doctorId),
    ticketNumber: row.ticketNumber,
    status: row.status,
    active: row.active,
    version: row.version,
    inServiceAt: row.inServiceAt instanceof Date && !Number.isNaN(row.inServiceAt.getTime())
      ? row.inServiceAt.toISOString() : null,
  };
}
