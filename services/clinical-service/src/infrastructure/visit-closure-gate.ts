import type { mongo, ClientSession } from 'mongoose';
type Db=mongo.Db;type MongoClient=mongo.MongoClient;
export type ClosureIdentity={operationId:string;facilityId:string;visitId:string;expectedVersion:number};
type Gate={_id:string;sequence:number;holder:ClosureIdentity|null};
type Tombstone=ClosureIdentity & {_id:string;releasedAt:Date};
export function parseClosureIdentity(raw:unknown):ClosureIdentity {
 if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('INVALID_CLOSURE_IDENTITY');
 const b=raw as Record<string,unknown>;
 if(Object.keys(b).length!==4||typeof b.operationId!=='string'||!/^[a-f0-9]{32}$/.test(b.operationId)||typeof b.facilityId!=='string'||!/^[a-f0-9]{24}$/.test(b.facilityId)||typeof b.visitId!=='string'||!/^[a-f0-9]{24}$/.test(b.visitId)||typeof b.expectedVersion!=='number'||!Number.isSafeInteger(b.expectedVersion)||b.expectedVersion<0||b.expectedVersion>2147483646)throw Error('INVALID_CLOSURE_IDENTITY');
 return {operationId:b.operationId,facilityId:b.facilityId,visitId:b.visitId,expectedVersion:b.expectedVersion};
}
export function sameClosure(a:ClosureIdentity,b:ClosureIdentity){return a.operationId===b.operationId&&a.facilityId===b.facilityId&&a.visitId===b.visitId&&a.expectedVersion===b.expectedVersion;}
async function touch(db:Db,s:ClientSession,key:string){
 const g=await db.collection<Gate>('visit_closure_gates').findOneAndUpdate({_id:key},{$inc:{sequence:1},$setOnInsert:{holder:null}},{session:s,upsert:true,returnDocument:'after'});
 if(!g)throw Error('CLOSURE_GATE_UNAVAILABLE');return g;
}
/** The same gate document is written within every protected transaction. No lease expiry. */
export async function assertClosureWriteOpen(db:Db,s:ClientSession,key='global'){
 const g=await touch(db,s,key);if(g.holder!==null)throw Error('VISIT_CLOSURE_WRITE_PAUSED');
}
export async function changeClosureGate(client:MongoClient,db:Db,b:ClosureIdentity,action:'acquire'|'release',key='global'){
 const s=client.startSession();try{return await s.withTransaction(async()=>{
  const g=await touch(db,s,key), tomb=db.collection<Tombstone>('visit_closure_tombstones'),old=await tomb.findOne({_id:b.operationId},{session:s});
  if(old&&!sameClosure(old,b)||g.holder?.operationId===b.operationId&&!sameClosure(g.holder,b))throw Error('CLOSURE_IDENTITY_CONFLICT');
  if(action==='acquire'){
   if(old||g.holder!==null&&!sameClosure(g.holder,b))throw Error('CLOSURE_GATE_BUSY_OR_RELEASED');
   if(g.holder===null)await db.collection<Gate>('visit_closure_gates').updateOne({_id:key},{$set:{holder:b}},{session:s});
   return {...b,state:'ACQUIRED' as const};
  }
  if(!old)await tomb.insertOne({...b,_id:b.operationId,releasedAt:new Date()},{session:s});
  if(g.holder!==null&&sameClosure(g.holder,b))await db.collection<Gate>('visit_closure_gates').updateOne({_id:key},{$set:{holder:null}},{session:s});
  return {...b,state:'RELEASED' as const};
 },{readPreference:'primary',readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:5000});}finally{await s.endSession();}
}
