import type {Authorization,Permission} from '../application/contracts.js';
import {check,id,PharmacyError} from '../domain/policy.js';
export class HttpIam implements Authorization{
 constructor(private readonly origin:string,private readonly key:string){}
 async authorize(token:string,permission:Permission){let response:Response;try{response=await fetch(this.origin+'/internal/s5/pharmacy/authorize',{method:'POST',headers:{authorization:'Bearer '+token,'x-shms-service-key':this.key,'content-type':'application/json'},body:JSON.stringify({permission}),signal:AbortSignal.timeout(6000)});}catch{throw new PharmacyError('IAM_UNAVAILABLE',503);}
 if(response.status===401||response.status===403)throw new PharmacyError(response.status===401?'AUTHENTICATION_REQUIRED':'FORBIDDEN',response.status);
 check(response.ok,'IAM_UNAVAILABLE',503);try{const {data:d}=await response.json();check(d?.contractVersion===1&&d.allowed===true&&d.permission===permission,'IAM_INVALID_RESPONSE',503);return{facilityId:id(d.facilityId),accountId:id(d.accountId),staffId:id(d.staffId)};}catch{throw new PharmacyError('IAM_INVALID_RESPONSE',503);}
 }
}
