import {timingSafeEqual} from 'node:crypto';
import express,{type Express,type ErrorRequestHandler} from 'express';
import {Types,type mongo,type ClientSession} from 'mongoose';
type Db=mongo.Db;const ObjectId=Types.ObjectId;
export type CancellationIdentity={operationId:string;facilityId:string;visitId:string;expectedVersion:number};
export type CancellationAction='probe'|'acquire'|'inspect'|'release'|'seal';
type Gate={_id:string;sequence:number;holder:CancellationIdentity|null};
type Tombstone=CancellationIdentity&{_id:string;releasedAt:Date};
type Fence=CancellationIdentity&{_id:string;cancelledAt:Date};
type Run=<T>(fn:(s:ClientSession)=>Promise<T>)=>Promise<T>;
const protocol='SHMS_VISIT_CANCEL_V1',service='S3',database='shms_clinical';
const states={probe:'READY',acquire:'ACQUIRED',inspect:'INSPECTED',release:'RELEASED',seal:'SEALED'} as const;
const tables=["clinical_records", "clinical_record_versions", "clinical_observations", "nursing_intakes", "nursing_intake_requests", "diagnostic_order_drafts", "diagnostic_orders", "diagnostic_result_projections", "diagnostic_cancellations", "prescriptions", "journey_clinical_plans", "outbox_events", "inbox_events", "patient_alerts"] as const;
function obj(v:unknown):v is Record<string,unknown>{return !!v&&typeof v==='object'&&!Array.isArray(v);}
export function parseIdentity(raw:unknown):CancellationIdentity{
 if(!obj(raw)||Object.keys(raw).length!==4||typeof raw.operationId!=='string'||!/^[a-f0-9]{32}$/.test(raw.operationId)||typeof raw.facilityId!=='string'||!/^[a-f0-9]{24}$/.test(raw.facilityId)||typeof raw.visitId!=='string'||!/^[a-f0-9]{24}$/.test(raw.visitId)||typeof raw.expectedVersion!=='number'||!Number.isSafeInteger(raw.expectedVersion)||raw.expectedVersion<0||raw.expectedVersion>2147483646)throw Error('INVALID_CANCELLATION_IDENTITY');
 return {operationId:raw.operationId,facilityId:raw.facilityId,visitId:raw.visitId,expectedVersion:raw.expectedVersion};
}
export function sameIdentity(a:CancellationIdentity|null|undefined,b:CancellationIdentity){return !!a&&a.operationId===b.operationId&&a.facilityId===b.facilityId&&a.visitId===b.visitId&&a.expectedVersion===b.expectedVersion;}
const fenceKey=(facilityId:string,visitId:string)=>`${facilityId}:${visitId}`;
export async function hasCancellationFence(db:Db,s:ClientSession,facilityId:string,visitId:string){return !!await db.collection<Fence>('cancelled_visit_fences').findOne({_id:fenceKey(facilityId,visitId)},{session:s,maxTimeMS:2000});}
async function touch(db:Db,s:ClientSession,key:string){const g=await db.collection<Gate>('visit_closure_gates').findOneAndUpdate({_id:key},{$inc:{sequence:1},$setOnInsert:{holder:null}},{session:s,upsert:true,returnDocument:'after'});if(!g)throw Error('CANCELLATION_GATE_UNAVAILABLE');return g;}
// S5 reservation creation uses this same guard, while existing S3/S4/S6 transactions
// already write the identical gate document via assertClosureWriteOpen.
export async function cancellationWriteOpen(db:Db,s:ClientSession,key='global'){return (await touch(db,s,key)).holder===null;}
async function blockers(db:Db,s:ClientSession,b:CancellationIdentity){
 const fs=[new ObjectId(b.facilityId),b.facilityId],vs=[new ObjectId(b.visitId),b.visitId];
 const where={facilityId:{$in:fs},$or:[{visitId:{$in:vs}},{'payload.visitId':{$in:vs}},{'payload.data.visitId':{$in:vs}},{'envelope.payload.visitId':{$in:vs}},{'batch.visitId':{$in:vs}},{'result.visitId':{$in:vs}},{'metadata.visitId':{$in:vs}},{createdFromVisitId:{$in:vs}},{sourceVisitId:{$in:vs}}]};
 const out:string[]=[];
 for(const table of tables){if(await db.collection(table).findOne(where,{session:s,projection:{_id:1},maxTimeMS:1500}))out.push(table.toUpperCase());}
 return out;
}
export async function handleVisitCancellation(db:Db,run:Run,key:string,action:CancellationAction,b:CancellationIdentity){
 if(db.databaseName!==database)throw Error('CANCELLATION_DB_SCOPE');
 const result=(reasons:string[]=[])=>({protocol,service,state:states[action],identity:b,blockers:reasons});
 if(action==='probe'){await db.command({ping:1},{timeoutMS:2000});return result();}
 return run(async s=>{
  const gates=db.collection<Gate>('visit_closure_gates'),tombs=db.collection<Tombstone>('visit_closure_tombstones'),fences=db.collection<Fence>('cancelled_visit_fences'),fk=fenceKey(b.facilityId,b.visitId);
  if(action==='inspect'){
   const gate=await gates.findOne({_id:key},{session:s});if(!sameIdentity(gate?.holder,b)||await fences.findOne({_id:fk},{session:s}))throw Error('CANCELLATION_GATE_NOT_HELD');
   return result(await blockers(db,s,b));
  }
  const g=await touch(db,s,key),old=await tombs.findOne({_id:b.operationId},{session:s}),fence=await fences.findOne({_id:fk},{session:s});
  if(old&&!sameIdentity(old,b)||g.holder?.operationId===b.operationId&&!sameIdentity(g.holder,b))throw Error('CANCELLATION_IDENTITY_CONFLICT');
  if(action==='acquire'){
   if(old||fence||g.holder!==null&&!sameIdentity(g.holder,b))throw Error('CANCELLATION_GATE_BUSY_OR_TERMINAL');
   if(g.holder===null)await gates.updateOne({_id:key},{$set:{holder:b}},{session:s});return result();
  }
  if(action==='seal'){
   if(fence){if(!sameIdentity(fence,b)||!old||sameIdentity(g.holder,b))throw Error('CANCELLATION_FENCE_CONFLICT');return result();}
   if(old||!sameIdentity(g.holder,b))throw Error('CANCELLATION_GATE_NOT_HELD');
   if((await blockers(db,s,b)).length)throw Error('CANCELLATION_SEAL_BLOCKED');
   await fences.insertOne({...b,_id:fk,cancelledAt:new Date()},{session:s});
   await tombs.insertOne({...b,_id:b.operationId,releasedAt:new Date()},{session:s});
   await gates.updateOne({_id:key},{$set:{holder:null}},{session:s});return result();
  }
  // ABORTED: release only this operation's holder, fence off delayed acquires.
  if(fence&&sameIdentity(fence,b))throw Error('CANCELLATION_ALREADY_SEALED');
  if(!old)await tombs.insertOne({...b,_id:b.operationId,releasedAt:new Date()},{session:s});
  if(sameIdentity(g.holder,b))await gates.updateOne({_id:key},{$set:{holder:null}},{session:s});return result();
 });
}
export function registerVisitCancellationRoute(app:Express,keyName:string,handle:(action:CancellationAction,b:CancellationIdentity)=>Promise<unknown>){
 const secret=process.env[keyName]?.trim();if(!secret)return;
 if(!/^[a-f0-9]{64}$/i.test(secret)||Object.entries(process.env).some(([k,v])=>k!==keyName&&/(KEY|SECRET|TOKEN|PASSWORD)$/i.test(k)&&v?.trim().toLowerCase()===secret.toLowerCase()))throw Error('INVALID_VISIT_CANCELLATION_KEY');
 const router=express.Router();
 router.post('/',(q,r,n)=>{r.set('Cache-Control','no-store');const key=q.get('x-shms-visit-completion-key')??'';if(!/^[a-f0-9]{64}$/i.test(key)||!timingSafeEqual(Buffer.from(key,'hex'),Buffer.from(secret,'hex'))){r.status(401).json({error:{code:'INTERNAL_CALLER_UNAUTHORIZED'}});return;}if(!q.is('application/json')||Object.keys(q.query).length){r.status(400).json({error:{code:'INVALID_BODY'}});return;}n();},express.json({limit:'2kb',strict:true,inflate:false}),async(q,r)=>{
  let b:CancellationIdentity,action:CancellationAction;try{if(!obj(q.body)||Object.keys(q.body).length!==2||typeof q.body.action!=='string'||!Object.hasOwn(states,q.body.action))throw Error('INVALID_ACTION');action=q.body.action as CancellationAction;b=parseIdentity(q.body.identity);}catch{r.status(400).json({error:{code:'INVALID_CANCELLATION_REQUEST'}});return;}
  try{r.json({data:await handle(action,b)});}catch{r.status(503).json({error:{code:'VISIT_CANCELLATION_EVIDENCE_UNAVAILABLE'}});}
 });
 router.use(((e,_q,r,_n)=>{r.status(e?.type==='entity.too.large'?413:400).json({error:{code:'INVALID_BODY'}});}) as ErrorRequestHandler);
 app.use('/internal/s2/visit-cancellation',router);
}
