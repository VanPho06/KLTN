import {check} from '../domain/policy.js';
import {unbilledHoldMinutes} from '../domain/reservation-lifecycle.policy.js';
export function loadConfig(env:NodeJS.ProcessEnv=process.env){
 unbilledHoldMinutes(env.PHARMACY_UNBILLED_HOLD_MINUTES);
 const port=Number(env.PORT??'3005');check(Number.isSafeInteger(port)&&port>0&&port<=65535,'INVALID_PORT');
 const uri=env.MONGODB_URI;check(uri&&/^mongodb(?:\+srv)?:\/\//.test(uri),'MONGODB_URI_REQUIRED');
 const iam=new URL(env.IAM_BASE_URL??'http://127.0.0.1:3001');check(!iam.username&&!iam.password&&iam.pathname==='/'&&!iam.search&&!iam.hash&&['http:','https:'].includes(iam.protocol),'INVALID_IAM_URL');check(iam.protocol==='https:'||env.NODE_ENV!=='production'&&['127.0.0.1','localhost','[::1]'].includes(iam.hostname),'INSECURE_IAM_URL');
 const iamKey=env.IAM_S5_SHARED_KEY??'',clinicalKey=env.CLINICAL_S5_SHARED_KEY??'';check(/^[a-f0-9]{64}$/i.test(iamKey)&&/^[a-f0-9]{64}$/i.test(clinicalKey)&&iamKey.toLowerCase()!==clinicalKey.toLowerCase(),'INVALID_OR_REUSED_SERVICE_KEY');
 const proofKey=env.PHARMACY_S3_PROOF_KEY?.trim();const proofUrl=env.S3_PROOF_BASE_URL?.trim();
 check(Boolean(proofKey)===Boolean(proofUrl),'INCOMPLETE_S3_PROOF_CONFIG');
 let proofOrigin:string|undefined;
 if(proofKey&&proofUrl){check(/^[a-f0-9]{64}$/i.test(proofKey)&&![iamKey,clinicalKey].some(k=>k.toLowerCase()===proofKey.toLowerCase()),'INVALID_S3_PROOF_KEY');const u=new URL(proofUrl);check(!u.username&&!u.password&&u.pathname==='/'&&!u.search&&!u.hash&&(u.protocol==='https:'||u.protocol==='http:'&&env.NODE_ENV!=='production'&&['127.0.0.1','localhost','[::1]'].includes(u.hostname)),'INVALID_S3_PROOF_URL');proofOrigin=u.origin;}
 const billingKey=env.PHARMACY_S6_SHARED_KEY?.trim(),billingUrl=env.S6_BILLING_BASE_URL?.trim();let billingOrigin:string|undefined;
 check(Boolean(billingKey)===Boolean(billingUrl),'INCOMPLETE_S6_CONFIG');
 if(billingKey&&billingUrl){check(env.NODE_ENV!=='production'&&proofKey&&proofOrigin&&/^[a-f0-9]{64}$/i.test(billingKey)&&![iamKey,clinicalKey,proofKey].some(k=>k.toLowerCase()===billingKey.toLowerCase()),'INVALID_S6_PILOT_CONFIG');const u=new URL(billingUrl);check(!u.username&&!u.password&&u.pathname==='/'&&!u.search&&!u.hash&&['https:','http:'].includes(u.protocol)&&(u.protocol==='https:'||['127.0.0.1','localhost','[::1]'].includes(u.hostname)),'INVALID_S6_URL');billingOrigin=u.origin;}
 return{port,uri,iam:iam.origin,iamKey,clinicalKey,proofKey,proofOrigin,billingKey,billingOrigin};
}
