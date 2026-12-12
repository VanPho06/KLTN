import {timingSafeEqual} from 'node:crypto';
import express,{type Express} from 'express';
import {parseClosureIdentity,type ClosureIdentity} from '../../infrastructure/visit-closure-gate.js';
export function registerClosureGate(app:Express,keyName:string,change:(b:ClosureIdentity,action:'acquire'|'release')=>Promise<object>){
 const secret=process.env[keyName]?.trim();if(!secret)return;
 if(!/^[a-f0-9]{64}$/i.test(secret)||Object.entries(process.env).some(([k,v])=>k!==keyName&&/(KEY|SECRET|TOKEN|PASSWORD)$/i.test(k)&&v?.trim().toLowerCase()===secret.toLowerCase()))throw Error('INVALID_VISIT_CLOSURE_KEY');
 app.post('/internal/s2/visit-closure-gate/:action',(q,r,n)=>{
  r.set('Cache-Control','no-store');const k=q.get('x-shms-visit-completion-key')??'';
  if(!/^[a-f0-9]{64}$/i.test(k)||!timingSafeEqual(Buffer.from(k,'hex'),Buffer.from(secret,'hex'))){r.status(401).json({error:{code:'INTERNAL_CALLER_UNAUTHORIZED'}});return;}
  if(!q.is('application/json')||Object.keys(q.query).length||!['probe','acquire','release'].includes(String(q.params.action))){r.status(400).json({error:{code:'INVALID_BODY'}});return;}n();
 },express.json({limit:'2kb',strict:true,inflate:false}),async(q,r)=>{
  let b:ClosureIdentity;try{b=parseClosureIdentity(q.body);}catch{r.status(400).json({error:{code:'INVALID_CLOSURE_IDENTITY'}});return;}
  try{const data=q.params.action==='probe'?{...b,state:'READY'}:await change(b,q.params.action==='acquire'?'acquire':'release');r.json({data:{...data,protocol:'SHMS_CLOSURE_GATE_V1'}});}catch{r.status(503).json({error:{code:'CLOSURE_GATE_UNAVAILABLE'}});}
 });
}
