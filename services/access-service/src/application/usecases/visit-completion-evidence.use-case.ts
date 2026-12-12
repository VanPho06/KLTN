import {binding,obj,iso,sameBinding,HASH,parseClinical,parseDiagnostics,parseFinance,type Binding} from '../../domain/reception/visit-completion-evidence.protocol.js';
import {reconcileVisit} from '../../domain/reception/visit-scope-evidence.policy.js';
const SERVICES=['S3','S4','S6'] as const;
type Service=typeof SERVICES[number];
type State='PASSED'|'BLOCKED'|'UNAVAILABLE'|'NOT_CHECKED';
type Check={service:'S2'|Service;state:State;blockers:string[];checkedAt:string|null};
const codes=(v:unknown):string[]=>{if(!Array.isArray(v)||v.length>100||!v.every(x=>typeof x==='string'&&/^[A-Z0-9_]{1,100}$/.test(x)))throw Error('INVALID_LOCAL_EVIDENCE');return v;};
const empty=(service:Service,state:State,blocker:string):Check=>({service,state,blockers:[blocker],checkedAt:null});
function config(service:Service){
 const name=`VISIT_COMPLETION_${service}_KEY`,key=process.env[name]?.trim()??'',raw=process.env[`VISIT_COMPLETION_${service}_BASE_URL`]?.trim();
 if(!HASH.test(key)||!raw||Object.entries(process.env).some(([k,v])=>k!==name&&/(KEY|SECRET|TOKEN|PASSWORD)$/i.test(k)&&v?.trim().toLowerCase()===key))throw Error('EVIDENCE_NOT_CONFIGURED');
 const url=new URL(raw);if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.search||url.hash||url.pathname!=='/'||process.env.NODE_ENV==='production'&&url.protocol!=='https:')throw Error('EVIDENCE_ORIGIN_INVALID');
 return {url:new URL('/internal/s2/visit-completion-evidence',url),key};
}
export type ClosureIdentity={operationId:string;facilityId:string;visitId:string;expectedVersion:number};
export function assertClosureConfig(){for(const s of SERVICES)config(s);}
export async function callClosureGate(s:Service,b:ClosureIdentity,action:'probe'|'acquire'|'release'){
 const {url,key}=config(s);const target=new URL('/internal/s2/visit-closure-gate/'+action,url);
 const response=await fetch(target,{method:'POST',redirect:'error',signal:AbortSignal.timeout(6000),headers:{'Content-Type':'application/json','X-SHMS-Visit-Completion-Key':key},body:JSON.stringify(b)});
 if(!response.ok||!response.headers.get('content-type')?.includes('application/json')||!response.body)throw Error('CLOSURE_GATE_UNAVAILABLE');
 const reader=response.body.getReader(),parts:Uint8Array[]=[];let size=0;
 try{for(;;){const r=await reader.read();if(r.done)break;size+=r.value.byteLength;if(size>4096){await reader.cancel();throw Error('CLOSURE_GATE_RESPONSE_LIMIT');}parts.push(r.value);}}finally{reader.releaseLock();}
 const data=obj(obj(JSON.parse(Buffer.concat(parts).toString('utf8'))).data);
 if(data.protocol!=='SHMS_CLOSURE_GATE_V1'||data.state!==(action==='probe'?'READY':action==='acquire'?'ACQUIRED':'RELEASED')||data.operationId!==b.operationId||data.facilityId!==b.facilityId||data.visitId!==b.visitId||data.expectedVersion!==b.expectedVersion)throw Error('CLOSURE_GATE_IDENTITY_MISMATCH');
}
async function call(s:Service,b:Binding){
 const {url,key}=config(s),response=await fetch(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(6000),headers:{'Content-Type':'application/json','X-SHMS-Visit-Completion-Key':key},body:JSON.stringify(b)});
 if(!response.ok||!response.headers.get('content-type')?.includes('application/json')||!response.body)throw Error('EVIDENCE_UNAVAILABLE');
 const reader=response.body.getReader(),parts:Uint8Array[]=[];let size=0;
 try{while(true){const r=await reader.read();if(r.done)break;size+=r.value.byteLength;if(size>1048576){await reader.cancel();throw Error('EVIDENCE_RESPONSE_LIMIT');}parts.push(r.value);}}finally{reader.releaseLock();}
 const data=obj(JSON.parse(Buffer.concat(parts).toString('utf8'))).data;
 if(s==='S6'&&obj(data).financialScope!=='VISIT')throw Error('FINANCIAL_SCOPE_MISMATCH');
 const parser=s==='S3'?parseClinical:s==='S4'?parseDiagnostics:parseFinance;
 const evidence=parser(data,b);const age=Date.now()-Date.parse(evidence.checkedAt);if(age< -30000||age>30000)throw Error('EVIDENCE_TIME_INVALID');return evidence;
}
/** S2 authenticates user and verifies local scope before invoking this read-only function. */
export async function assessVisitCompletion(readLocal:()=>Promise<unknown>,facilityId:string,visitId:string,requesterAccountId:string){
 const initial=obj(await readLocal());
 if(initial.visitId!==visitId||initial.scope!=='S2_LOCAL_ONLY'||initial.canClose!==false)throw Error('LOCAL_EVIDENCE_INVALID');
 const patientId=initial.patientId,version=initial.version,visitStatus=initial.visitStatus;
 const checks:Check[]=[{service:'S2',state:initial.localReady===true?'PASSED':'BLOCKED',blockers:codes(initial.blockers),checkedAt:iso(initial.checkedAt)}];
 const finish=()=>({contractVersion:3,scope:'VISIT_SCOPE_SNAPSHOT_ONLY',visitId,patientId,version,visitStatus,checks,assessment:checks.some(c=>c.state==='UNAVAILABLE')?'UNAVAILABLE':checks.every(c=>c.state==='PASSED')?'NO_BLOCKERS_IN_SNAPSHOTS':'BLOCKED',canClose:false as const,externalVerification:'NOT_FENCED',checkedAt:new Date().toISOString()});
 if(initial.localReady!==true||!initial.sourceProof){checks.push(...SERVICES.map(s=>empty(s,'NOT_CHECKED','S2_NOT_READY')));return finish();}
 const b=binding(initial.sourceProof);if(b.facilityId!==facilityId||b.visitId!==visitId||b.patientId!==patientId||b.visitVersion!==version||b.visitStatus!==visitStatus||b.requesterAccountId!==requesterAccountId)throw Error('LOCAL_BINDING_INVALID');
 const settled=await Promise.allSettled(SERVICES.map(s=>call(s,b)));
 // A result from any service is never interpreted as authority for missing services.
 if(settled.some(r=>r.status==='rejected')){settled.forEach((r,i)=>checks.push(empty(SERVICES[i]!,r.status==='rejected'?'UNAVAILABLE':'NOT_CHECKED',r.status==='rejected'?'SERVICE_EVIDENCE_UNAVAILABLE':'CROSS_SOURCE_CHECK_INCOMPLETE')));return finish();}
 const a=settled.map(r=>{if(r.status!=='fulfilled')throw Error('EVIDENCE_UNAVAILABLE');return r.value;});
 // Parser for each slot is selected by service and has already validated scope and binding.
 const c=a[0],d=a[1],f=a[2];
 if(!c||!d||!f||!('prescriptions' in c)||!('tasks' in d)||!('financialReady' in f))throw Error('EVIDENCE_TYPES_INVALID');
 const blockers=reconcileVisit(b,c,d,f);SERVICES.forEach((s,i)=>checks.push({service:s,state:blockers[s].length?'BLOCKED':'PASSED',blockers:blockers[s],checkedAt:a[i]!.checkedAt}));
 try{const after=obj(await readLocal());if(after.localReady!==true||after.canClose!==false||!sameBinding(binding(after.sourceProof),b)){checks[0]={service:'S2',state:'BLOCKED',blockers:['VISIT_CHANGED_DURING_CHECK'],checkedAt:null};}}catch{checks[0]={service:'S2',state:'UNAVAILABLE',blockers:['LOCAL_RECHECK_UNAVAILABLE'],checkedAt:null};}
 return finish();
}
