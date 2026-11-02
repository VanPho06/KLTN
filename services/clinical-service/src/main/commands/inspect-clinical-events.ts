import 'dotenv/config';
import mongoose from 'mongoose';
import { requiredMongoUri } from '@shms/clinical-events/worker';
import { connectClinicalDatabase } from '../../infrastructure/database/mongoose/connection.js';
async function main() {
  await connectClinicalDatabase(requiredMongoUri(process.env));
  const rows=await mongoose.connection.db!.collection('outbox_events').find({eventType:'ClinicalRecordSigned.v1'},
    {projection:{_id:0,eventId:1,status:1,attempts:1,lastError:1,nextAttemptAt:1,publishedAt:1,processedAt:1,updatedAt:1},maxTimeMS:5000}).sort({createdAt:-1}).limit(20).toArray();
  console.log(JSON.stringify({database:'shms_clinical',collection:'outbox_events',items:rows},null,2));
}
main().catch(()=>{console.error('EVENT_INSPECTION_FAILED');process.exitCode=1;}).finally(()=>mongoose.disconnect());
