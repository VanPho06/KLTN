import 'dotenv/config';
import mongoose from 'mongoose';
import { loadConfig } from '../config.js';
import { connectAccessDatabase } from '../../infrastructure/database/mongoose/connection.js';
import { FacilityModel } from '../../infrastructure/database/mongoose/models/facility.model.js';
import { DepartmentModel } from '../../infrastructure/database/mongoose/models/department.model.js';
import { SpecialtyModel } from '../../infrastructure/database/mongoose/models/specialty.model.js';
import { RoomModel } from '../../infrastructure/database/mongoose/models/room.model.js';

async function main() {
  await connectAccessDatabase(loadConfig().mongoUri);
  const db = mongoose.connection.db!;
  const available = new Set((await db.listCollections({}, { nameOnly: true }).toArray()).map(x => x.name));
  for (const name of ['facilities', 'departments', 'specialties', 'rooms']) {
    console.log({ collection: name, exists: available.has(name), count: available.has(name) ? await db.collection(name).countDocuments({}) : 0 });
  }
  const id = new mongoose.Types.ObjectId('7f3500000000000000000001');
  const fixture = await FacilityModel.findById(id).select('_id facilityCode status').lean().exec();
  console.log({ existingIamDemoFacility: fixture ?? null });
}
main().catch((error: unknown) => {
  console.error('Không đọc được catalog:', error instanceof Error ? error.name : 'UnknownError');
  process.exitCode = 1;
}).finally(() => mongoose.disconnect());
