import {check,PharmacyError,object} from '../domain/policy.js';
import type {BillingQuote} from '../domain/sale-quote.js';
export type RxLock={facilityId:string;prescriptionId:string;reservationId:string;contentHash:string};
export interface DispensingBridge {lock(x:RxLock):Promise<void>;invoice(x:BillingQuote,readOnly:boolean):Promise<unknown>;complete(x:RxLock):Promise<void>;unlock(x:RxLock):Promise<void>;cancel(x:BillingQuote,actorAccountId:string):Promise<unknown>}
export class HttpDispensingBridge implements DispensingBridge {
 constructor(private readonly s3:string,private readonly s3Key:string,private readonly s6:string,private readonly s6Key:string){}
 private async call(origin:string,key:string,path:string,body:unknown){let r:Response;try{r=await fetch(origin+path,{method:'POST',headers:{'content-type':'application/json','x-shms-service-key':key},body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(7000)});}catch{throw new PharmacyError('DISPENSING_DEPENDENCY_UNAVAILABLE',503);}
  if(r.status===409||r.status===404)throw new PharmacyError('DISPENSING_DEPENDENCY_CONFLICT',409);
  check(r.ok,'DISPENSING_DEPENDENCY_UNAVAILABLE',503);try{const b=object(await r.json(),['data']);return b.data;}catch{throw new PharmacyError('DISPENSING_DEPENDENCY_INVALID',503);}}
 private async clinical(x:RxLock,complete:boolean){const b=object(await this.call(this.s3,this.s3Key,complete?'/internal/s5/dispense-complete':'/internal/s5/dispense-lock',x),['reservationId','contentHash','status']);check(b.reservationId===x.reservationId&&b.contentHash===x.contentHash&&(complete?b.status==='DISPENSED':['LOCKED','DISPENSED'].includes(String(b.status))),'S3_LOCK_INVALID',503);}
 lock(x:RxLock){return this.clinical(x,false);}
 complete(x:RxLock){return this.clinical(x,true);}
 unlock(x:RxLock){return this.call(this.s3,this.s3Key,'/internal/s5/dispense-unlock',x).then(raw=>{const b=object(raw,['reservationId','contentHash','status']);check(b.reservationId===x.reservationId&&b.contentHash===x.contentHash&&b.status==='UNLOCKED','S3_UNLOCK_INVALID',503);});}
 cancel(x:BillingQuote,actorAccountId:string){return this.call(this.s6,this.s6Key,'/internal/s5/drug-invoice/cancel',{quote:x,actorAccountId});}
 invoice(x:BillingQuote,readOnly:boolean){return this.call(this.s6,this.s6Key,readOnly?'/internal/s5/drug-invoice/status':'/internal/s5/drug-invoice/open',x);}
}
