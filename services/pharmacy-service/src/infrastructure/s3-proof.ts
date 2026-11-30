import {check,PharmacyError} from '../domain/policy.js';
export interface PrescriptionProofReader { read(facilityId:string,prescriptionId:string):Promise<unknown>; list?(facilityId:string,query:string,after:string|undefined,limit:number):Promise<unknown>; }
export class HttpPrescriptionProof implements PrescriptionProofReader {
 constructor(private readonly origin:string,private readonly key:string){}
 async list(facilityId:string,q:string,after:string|undefined,limit:number):Promise<unknown>{
  try{const response=await fetch(this.origin+'/internal/s5/prescription-queue',{method:'POST',headers:{'content-type':'application/json','x-shms-service-key':this.key},body:JSON.stringify({facilityId,q,after,limit}),redirect:'error',signal:AbortSignal.timeout(10000)});check(response.ok,'S3_QUEUE_UNAVAILABLE',503);const body=await response.json();return body.data;}catch{throw new PharmacyError('S3_QUEUE_UNAVAILABLE',503);}
 }
 async read(facilityId:string,prescriptionId:string):Promise<unknown>{
  let response:Response;try{response=await fetch(this.origin+'/internal/s5/prescription-proof',{method:'POST',headers:{'content-type':'application/json','x-shms-service-key':this.key},body:JSON.stringify({facilityId,prescriptionId}),redirect:'error',signal:AbortSignal.timeout(5000)});}catch{throw new PharmacyError('S3_PROOF_UNAVAILABLE',503);}
  if(response.status===404||response.status===409)throw new PharmacyError('PRESCRIPTION_NOT_ELIGIBLE',409);
  check(response.ok,'S3_PROOF_UNAVAILABLE',503);
  try{const body:unknown=await response.json();check(body&&typeof body==='object'&&'data' in body,'S3_PROOF_UNAVAILABLE',503);return body.data;}catch{throw new PharmacyError('S3_PROOF_UNAVAILABLE',503);}
 }
}
