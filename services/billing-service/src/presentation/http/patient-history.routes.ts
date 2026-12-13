import {Router,type Request,type Response} from 'express';
import {bearer,id,pageQuery,emptyQuery,PatientHistoryError,unavailable} from '../../domain/patient-history.policy.js';
import type {HistoryRequest} from '../../application/ports/patient-history.port.js';
import type {PatientHistoryUseCase} from '../../application/usecases/patient-history.use-case.js';
export type HistoryRoute={path:string;kind:string;page?:boolean;visit?:boolean;file?:boolean};
export function createPatientHistoryRouter(useCase:PatientHistoryUseCase,routes:HistoryRoute[]){
 const router=Router();
 // Limit per source IP; bounded map; same backend ownership checks on every request.
 const buckets=new Map<string,{until:number;count:number}>();let sweep=0;
 for(const route of routes)router.get(route.path,async(q:Request,r:Response)=>{
  r.set('Cache-Control','no-store, private');r.set('X-Content-Type-Options','nosniff');r.set('Referrer-Policy','no-referrer');
  try{
   const now=Date.now();if(now-sweep>60000){for(const [k,v] of buckets)if(v.until<=now)buckets.delete(k);sweep=now;}
   const key=q.ip??q.socket.remoteAddress??'unknown';let b=buckets.get(key);
   if(!b||b.until<=now){if(!b&&buckets.size>=10000)throw new PatientHistoryError(429,'RATE_LIMITED','Vui lòng thử lại sau.');b={until:now+60000,count:0};buckets.set(key,b);}
   if(++b.count>120)throw new PatientHistoryError(429,'RATE_LIMITED','Vui lòng thử lại sau.');
   const token=bearer(q.get('authorization'));
   const request:HistoryRequest={kind:route.kind,query:route.page?pageQuery(q.query,route.visit===true):{page:1,limit:20},...(q.params.id!==undefined?{id:id(q.params.id)}:{}),...(q.params.attachmentId!==undefined?{attachmentId:id(q.params.attachmentId)}:{})};
   if(!route.page)emptyQuery(q.query);
   const result=await useCase.execute(token,request);
   if(result.type==='file'){
    if(!route.file)throw unavailable();
    r.set('Content-Type',result.mime);r.set('Content-Disposition',`attachment; filename*=UTF-8''${encodeURIComponent(result.filename)}`);r.set('Content-Security-Policy',"default-src 'none'; sandbox");r.send(result.bytes);return;
   }
   if(route.file)throw unavailable();r.json({data:result.data});
  }catch(e){const x=e instanceof PatientHistoryError?e:unavailable();if(!r.headersSent)r.status(x.status).json({error:{code:x.code,message:x.message}});else r.destroy();}
 });
 return router;
}
