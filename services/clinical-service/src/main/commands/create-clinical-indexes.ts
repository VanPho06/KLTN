import 'dotenv/config';
import mongoose from 'mongoose';
import { connectClinicalDatabase } from '../../infrastructure/database/mongoose/connection.js';
import { initializeClinicalStorage } from '../../infrastructure/database/mongoose/clinical-storage.js';
async function main(){
  const uri=process.env.MONGODB_URI;if(!uri)throw new Error('Thiếu MONGODB_URI');
  await connectClinicalDatabase(uri);await initializeClinicalStorage(mongoose.connection);
  console.log('Đã chuẩn bị collections/indexes shms_clinical');
}
main().catch((e:unknown)=>{console.error('CLINICAL_INDEXES_FAILED',{errorName:e instanceof Error?e.name:'UnknownError'});process.exitCode=1;}).finally(()=>mongoose.disconnect());
