import {check} from '../domain/policy.js';
export function loadConfig(env:NodeJS.ProcessEnv=process.env){
 const port=Number(env.PORT??'3005');check(Number.isSafeInteger(port)&&port>0&&port<=65535,'INVALID_PORT');
 const uri=env.MONGODB_URI;check(uri&&/^mongodb(?:\+srv)?:\/\//.test(uri),'MONGODB_URI_REQUIRED');
 const iam=new URL(env.IAM_BASE_URL??'http://127.0.0.1:3001');check(!iam.username&&!iam.password&&iam.pathname==='/'&&!iam.search&&!iam.hash&&['http:','https:'].includes(iam.protocol),'INVALID_IAM_URL');check(iam.protocol==='https:'||env.NODE_ENV!=='production'&&['127.0.0.1','localhost','[::1]'].includes(iam.hostname),'INSECURE_IAM_URL');
 const iamKey=env.IAM_S5_SHARED_KEY??'',clinicalKey=env.CLINICAL_S5_SHARED_KEY??'';check(/^[a-f0-9]{64}$/i.test(iamKey)&&/^[a-f0-9]{64}$/i.test(clinicalKey)&&iamKey.toLowerCase()!==clinicalKey.toLowerCase(),'INVALID_OR_REUSED_SERVICE_KEY');
 return{port,uri,iam:iam.origin,iamKey,clinicalKey};
}
