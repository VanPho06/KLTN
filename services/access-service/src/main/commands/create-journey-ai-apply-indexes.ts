/** Explicit, additive and repeatable indexes; never drops existing data. */
import 'dotenv/config';
import mongoose from 'mongoose';
import { connectAccessDatabase } from '../../infrastructure/database/mongoose/connection.js';
import { MongoAppointmentRepository } from '../../infrastructure/database/mongoose/repositories/mongo-appointment.repository.js';
import { MongoJourneyAiApplyRepository } from '../../infrastructure/database/mongoose/repositories/mongo-journey-ai-apply.repository.js';
async function main(){
  if(!process.env.MONGODB_URI)throw new Error('Thiếu MONGODB_URI S2');
  await connectAccessDatabase(process.env.MONGODB_URI);
  const repo=new MongoJourneyAiApplyRepository(mongoose.connection,new MongoAppointmentRepository(mongoose.connection));
  await repo.ensureIndexes();
  await repo.assertIndexes();
  console.log('JOURNEY_APPLY_INDEXES_READY');
}
main().catch(e=>{console.error('JOURNEY_APPLY_INDEXES_FAILED',e instanceof Error?e.message:'Unknown');process.exitCode=1;})
  .finally(()=>mongoose.disconnect());
