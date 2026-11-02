import 'dotenv/config';
import mongoose from 'mongoose';
import { requiredMongoUri } from '@shms/clinical-events/worker';
import { connectClinicalDatabase } from '../../infrastructure/database/mongoose/connection.js';
import { assertClinicalStorage } from '../../infrastructure/database/mongoose/clinical-storage.js';
async function main() {
  await connectClinicalDatabase(requiredMongoUri(process.env));await assertClinicalStorage(mongoose.connection);
  await mongoose.connection.db!.collection('outbox_events').createIndex({ status:1,leaseUntil:1,createdAt:1 });
  console.log('CLINICAL_OUTBOX_WORKER_INDEXES_READY');
}
main().catch(()=>{console.error('OUTBOX_INDEXES_FAILED: chạy db:indexes S3.3 trước');process.exitCode=1;}).finally(()=>mongoose.disconnect());
