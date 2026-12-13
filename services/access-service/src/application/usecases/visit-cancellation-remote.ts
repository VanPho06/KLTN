import {CANCELLATION_SERVICES,type CancellationService,type CancellationIdentity,type CancellationAction} from '../../domain/reception/visit-cancellation.policy.js';
const keyPattern=/^[a-f0-9]{64}$/i;
const state={probe:'READY',acquire:'ACQUIRED',inspect:'INSPECTED',release:'RELEASED',seal:'SEALED'} as const;
function config(service:CancellationService){
 // Existing trusted S2 -> service completion keys are reused; no new credential is needed when configured.
 const name=`VISIT_COMPLETION_${service}_KEY`,key=process.env[name]?.trim()??'',raw=process.env[`VISIT_COMPLETION_${service}_BASE_URL`]?.trim();
 if(!keyPattern.test(key)||!raw||Object.entries(process.env).some(([k,v])=>k!==name&&/(KEY|SECRET|TOKEN|PASSWORD)$/i.test(k)&&v?.trim().toLowerCase()===key.toLowerCase()))throw Error('VISIT_CANCELLATION_CONFIG');
 const url=new URL(raw);if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.search||url.hash||url.pathname!=='/'||process.env.NODE_ENV==='production'&&url.protocol!=='https:')throw Error('VISIT_CANCELLATION_ORIGIN');
 return {url:new URL('/internal/s2/visit-cancellation',url),key};
}
export function assertCancellationConfig(){for(const service of CANCELLATION_SERVICES)config(service);}
export async function callCancellation(service:CancellationService,identity:CancellationIdentity,action:CancellationAction){
 const {url,key}=config(service),r=await fetch(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),headers:{'Content-Type':'application/json','X-SHMS-Visit-Completion-Key':key},body:JSON.stringify({identity,action})});
 if(!r.ok||!r.body||!r.headers.get('content-type')?.includes('application/json'))throw Error('CANCELLATION_SERVICE_UNAVAILABLE');
 const reader=r.body.getReader(),chunks:Uint8Array[]=[];let size=0;
 try{for(;;){const n=await reader.read();if(n.done)break;size+=n.value.byteLength;if(size>8192){await reader.cancel();throw Error('CANCELLATION_RESPONSE_LIMIT');}chunks.push(n.value);}}finally{reader.releaseLock();}
 const d=JSON.parse(Buffer.concat(chunks).toString('utf8'))?.data;
 if(!d||d.protocol!=='SHMS_VISIT_CANCEL_V1'||d.service!==service||d.state!==state[action]||!d.identity||Object.keys(d.identity).length!==4||Object.entries(identity).some(([k,v])=>d.identity[k]!==v)||!Array.isArray(d.blockers)||d.blockers.length>50||!d.blockers.every((x:unknown)=>typeof x==='string'&&/^[A-Z0-9_]{1,100}$/.test(x))||(action!=='inspect'&&d.blockers.length!==0))throw Error('CANCELLATION_RESPONSE_INVALID');
 return {service,blockers:d.blockers as string[]};
}
