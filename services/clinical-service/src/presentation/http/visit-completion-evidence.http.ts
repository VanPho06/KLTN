import {registerClosureGate} from './visit-closure-gate.routes.js';
import mongoose from 'mongoose';
import {changeClosureGate} from '../../infrastructure/visit-closure-gate.js';
import {timingSafeEqual} from 'node:crypto';
import express,{type Express,type ErrorRequestHandler} from 'express';
import {binding,HASH,type Binding} from './visit-completion-evidence.protocol.js';
/** Separate purpose-bound S2->service key. Disabled by default. No patient details in logs/errors. */
export function registerVisitCompletionEvidence(app:Express,keyName:string,scope:string,load:(b:Binding)=>Promise<object>){
 const secret=process.env[keyName]?.trim();if(!secret)return;
 if(!HASH.test(secret)||Object.entries(process.env).some(([k,v])=>k!==keyName&&/(KEY|SECRET|TOKEN|PASSWORD)$/i.test(k)&&v?.trim().toLowerCase()===secret))throw Error('INVALID_VISIT_COMPLETION_KEY');
 const router=express.Router();
 router.use((_q,r,n)=>{r.set('Cache-Control','no-store');n();});
 router.post('/',(q,r,n)=>{const key=q.get('x-shms-visit-completion-key')??'';if(!HASH.test(key)||!timingSafeEqual(Buffer.from(key,'hex'),Buffer.from(secret,'hex'))){r.status(401).json({error:{code:'INTERNAL_CALLER_UNAUTHORIZED'}});return;}if(!q.is('application/json')||Object.keys(q.query).length){r.status(400).json({error:{code:'INVALID_BODY'}});return;}n();},express.json({limit:'4kb',strict:true,inflate:false}),async(q,r)=>{
  let b:Binding;try{b=binding(q.body);}catch{r.status(400).json({error:{code:'INVALID_BINDING'}});return;}
  try{const evidence=await load(b);r.json({data:{...evidence,contractVersion:2,scope,binding:b,checkedAt:new Date().toISOString()}});}catch{r.status(503).json({error:{code:'VISIT_EVIDENCE_UNAVAILABLE'}});}
 });
 const errors:ErrorRequestHandler=(e,_q,r,_n)=>{r.status(e?.type==='entity.too.large'?413:400).json({error:{code:'INVALID_BODY'}});};router.use(errors);
 app.use('/internal/s2/visit-completion-evidence',router);
 registerClosureGate(app,keyName,(b,action)=>{const db=mongoose.connection.db;if(!db||db.databaseName!=='shms_clinical')throw Error('S3_UNAVAILABLE');return changeClosureGate(mongoose.connection.getClient(),db,b,action);});
}
