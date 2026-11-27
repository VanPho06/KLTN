import type { ClientSession } from 'mongodb';

import {
  col,
  N,
  now
} from './connection.js';

export async function lockFacilityConfig(
  session: ClientSession,
  facilityId: string
): Promise<void> {
  await col('facility_config_guards').updateOne(
    {
      _id: N(facilityId)
    },
    {
      $inc: { version: 1 },
      $set: { updatedAt: now() }
    },
    {
      upsert: true,
      session
    }
  );
}