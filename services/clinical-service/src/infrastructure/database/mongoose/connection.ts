import mongoose,{type ClientSession,type mongo} from 'mongoose';
import {assertClosureWriteOpen} from '../../visit-closure-gate.js';
const guarded=new WeakSet<object>();
function installClosureGuard(){
 const c=mongoose.connection;if(guarded.has(c))return;const original=c.transaction.bind(c);
 c.transaction=(function<T>(fn:(session:ClientSession)=>Promise<T>,options?:mongo.TransactionOptions){return original(async (session:ClientSession)=>{const db=c.db;if(!db)throw Error('S3_DB_UNAVAILABLE');await assertClosureWriteOpen(db,session);return fn(session);},options);}) as typeof c.transaction;guarded.add(c);
}
export async function readClosureSnapshot<T>(fn:(session:ClientSession)=>Promise<T>){const s=mongoose.connection.getClient().startSession();try{return await s.withTransaction(()=>fn(s),{readPreference:'primary',readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:5000});}finally{await s.endSession();}}
export async function connectClinicalDatabase(uri:string){
  await mongoose.connect(uri,{serverSelectionTimeoutMS:5000,autoCreate:false,autoIndex:false});
  if(mongoose.connection.db?.databaseName!=='shms_clinical'){
    await mongoose.disconnect();throw new Error('S3 phải sử dụng database shms_clinical');
  }
  installClosureGuard();
}
