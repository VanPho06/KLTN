import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { stdin, stdout } from 'node:process';
const root=process.cwd(), here=dirname(fileURLToPath(import.meta.url));
const arg=k=>{const i=process.argv.indexOf(k);return i<0?'':process.argv[i+1]??'';};
const scenario=arg('--scenario'), resume=arg('--resume'), phone=process.env.SHMS_REGRESSION_PHONE??'';
delete process.env.SHMS_REGRESSION_PHONE;
const idRE=/^[a-f0-9]{24}$/i, now=()=>new Date().toISOString();
const startedAt=now(), runId=startedAt.replace(/[:.]/g,'-')+'-'+randomBytes(3).toString('hex');
const catalog=[
 ['PAT-DB-001','Fresh registration persisted','One PENDING patient; bcrypt hash; tokenVersion 0','all'],
 ['OTP-004','Expired OTP','400 INVALID_OR_EXPIRED_OTP; account PENDING','Expiry'],
 ['OTP-012','Old OTP after re-registration','400 INVALID_OR_EXPIRED_OTP','Version'],
 ['OTP-013','New-version OTP activation','200; matching ACTIVE account','Version'],
 ['OTP-014','Rollback on version mismatch','Old challenge usedAt null; account PENDING','Version'],
 ['OTP-017','Old OTP after successful resend','400 INVALID_OR_EXPIRED_OTP; old challenge invalidated','Resend'],
 ['OTP-018','Latest OTP activation','200; matching ACTIVE account','Resend'],
 ['OTP-019','Five incorrect attempts then correct OTP','Six 400 responses; attempts 5; account PENDING','Attempts'],
 ['OTP-021','Concurrent verification of same challenge','Exactly one 200 and one 400; account ACTIVE; usedAt set','Version'],
 ['OTP-DB-004','Delivery state after successful request','deliveryStatus SENT','all']
];
const results=[], setup=[];let client,db,ObjectId,rl,accountId='',blocker='',lastIssue=0,finalState='UNKNOWN';
const selected=()=>catalog.filter(c=>c[3]==='all'||c[3]===scenario);
const safe=v=>typeof v==='string'&&/^[A-Za-z0-9_]{1,80}$/.test(v)?v:'UNKNOWN';
function mark(id,status,actual,detail=''){
 if(results.some(x=>x.id===id))return;
 const [,name,expected]=catalog.find(c=>c[0]===id); results.push({id,name,expected,actual,status,detail});
 console.log(`${status} ${id} ${actual} | ${name}${detail?' | '+detail:''}`);
}
function check(id,ok,actual,detail=''){mark(id,ok?'PASS':'FAIL',actual,detail);return ok;}
function stop(reason){blocker=reason;throw new Error('ControlledStop');}
async function api(path,body,port=3000){
 try{const r=await fetch(`http://localhost:${port}${path}`,{method:body===undefined?'GET':'POST',headers:{Accept:'application/json',...(body===undefined?{}:{'Content-Type':'application/json'})},body:body===undefined?undefined:JSON.stringify(body),redirect:'manual',signal:AbortSignal.timeout(25000)});let b=null;try{b=await r.json()}catch{}return {status:r.status,code:safe(b?.error?.code),body:b};}
 catch{return {status:0,code:'REQUEST_FAILED',body:null};}
}
const desc=r=>`${r.status}${r.code==='UNKNOWN'?'':' '+r.code}`;
const rejected=r=>r.status===400&&r.code==='INVALID_OR_EXPIRED_OTP';
const password=()=>`T!${randomBytes(18).toString('hex')}`;
const registration=p=>api('/auth/register',{phone,password:p});
const verify=(c,code)=>api('/auth/phone-verification/verify',{challengeId:c.id,code});
const dateValid=d=>d instanceof Date&&Number.isFinite(d.getTime());
async function accounts(){return db.collection('user_accounts').find({phone},{projection:{accountType:1,status:1,tokenVersion:1,password:1,verifiedAt:1}}).limit(2).toArray();}
async function account(){const rows=await accounts();if(rows.length!==1||rows[0]._id.toHexString()!==accountId||rows[0].accountType!=='PATIENT')stop('Test account identity mismatch');return rows[0];}
async function challenge(id){return db.collection('otp_challenges').findOne({_id:new ObjectId(id),accountId:new ObjectId(accountId),purpose:'VERIFY_ACCOUNT'},{projection:{accountTokenVersion:1,attempts:1,maxAttempts:1,usedAt:1,invalidatedAt:1,expiresAt:1,deliveryStatus:1,targetNormalized:1,targetType:1}});}
async function connect(){
 const health=await api('/health/ready',undefined,3001), gateway=await api('/health/live');
 if(health.status!==200||health.body?.status!=='ready'||!health.body?.database||gateway.status!==200||gateway.body?.service!=='api-gateway')stop('S1 or Gateway not ready');
 const service=join(root,'services','identity-patient-service'), req=createRequire(join(service,'package.json'));
 const driver=req('mongoose').mongo;ObjectId=driver.ObjectId;
 const uri=process.env.MONGODB_URI??req('dotenv').parse(readFileSync(join(service,'.env'))).MONGODB_URI;
 // Prevent accidental use of remote or SRV MongoDB. Require local dev URI.
 if(!uri||!/^mongodb:\/\//i.test(uri))stop('Local MongoDB URI required');
 const authority=uri.slice('mongodb://'.length).split(/[/?]/)[0].split('@').at(-1);
 if(!authority.split(',').every(h=>/^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(h)))stop('Only loopback MongoDB hosts allowed');
 client=new driver.MongoClient(uri,{serverSelectionTimeoutMS:8000,socketTimeoutMS:15000,readPreference:'primary'});await client.connect();db=client.db();
 if(db.databaseName!==health.body.database)stop('Database name mismatch');await db.command({ping:1});console.log('MongoDB direct read connection ready.');
}
async function initialize(){
 if(!/^0\d{9}$/.test(phone)||!['Version','Resend','Expiry','Attempts'].includes(scenario)||(resume&&!idRE.test(resume)))stop('Invalid input');
 await connect();const rows=await accounts();
 if(resume){if(rows.length!==1||rows[0]._id.toHexString()!==resume||rows[0].accountType!=='PATIENT'||rows[0].status!=='PENDING')stop('Resume requires exact PENDING test account');accountId=resume;mark('PAT-DB-001','SKIP','Not executed','Explicit resume');}
 else{if(rows.length)stop('Phone already exists; use another test phone or matching PENDING resume ID');}
 const r=await registration(password());setup.push({step:'registration',actual:desc(r)});
 const a=r.body?.account;if(r.status!==201||a?.accountType!=='PATIENT'||a?.status!=='PENDING'||!idRE.test(a?.accountId??'')||(resume&&a.accountId!==resume))stop('Registration failed');
 accountId=a.accountId;const saved=await account();
 const ok=saved.status==='PENDING'&&Number.isSafeInteger(saved.tokenVersion)&&saved.tokenVersion===a.tokenVersion&&typeof saved.password==='string'&&/^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/.test(saved.password);
 if(!resume)check('PAT-DB-001',ok&&saved.tokenVersion===0,ok?'Persisted':'Mismatch');
 if(!ok)stop('Registration database contract failed');
 console.log('Test account ID: '+accountId);
}
async function issue(){
 if((await account()).status!=='PENDING')stop('Account no longer PENDING');
 if(lastIssue){const ms=Math.max(0,lastIssue+65000-Date.now());if(ms){console.log(`Waiting ${Math.ceil(ms/1000)} seconds for SMS cooldown (local runner).`);await sleep(ms);}}
 const r=await api('/auth/phone-verification/request',{phone});lastIssue=Date.now();setup.push({step:'request OTP',actual:desc(r)});
 const id=r.body?.data?.challengeId,expiry=Date.parse(r.body?.data?.expiresAt??'');
 if(r.status!==202||!idRE.test(id??'')||!Number.isFinite(expiry)||expiry<=Date.now())stop('OTP request failed: '+desc(r));
 const c=await challenge(id),a=await account();if(!c||c.targetNormalized!==phone||c.targetType!=='PHONE'||c.accountTokenVersion!==a.tokenVersion||c.usedAt||c.invalidatedAt||c.attempts!==0||c.maxAttempts!==5||!dateValid(c.expiresAt)||Math.abs(c.expiresAt.getTime()-expiry)>1000)stop('OTP persistence contract failed');
 // Record every issued OTP delivery state; final test requires all to be SENT.
 setup.push({step:'delivery state',actual:safe(c.deliveryStatus)});
 rl??=createInterface({input:stdin,output:stdout});
 const code=(await rl.question('Enter the received 6-digit OTP locally (blank aborts): ')).trim();
 if(!/^\d{6}$/.test(code))stop('OTP not supplied');
 if(Date.now()>=expiry-5000)stop('OTP too close to expiration');
 return {id,expiry,code,version:c.accountTokenVersion};
}
async function activated(c,r){const a=await account(),x=await challenge(c.id);return r.status===200&&r.body?.data?.accountId===accountId&&r.body?.data?.status==='ACTIVE'&&a.status==='ACTIVE'&&dateValid(a.verifiedAt)&&dateValid(x?.usedAt);}
async function version(){
 const a=await issue(),old=await account();const r=await registration(password());const next=await account();setup.push({step:'re-registration',actual:desc(r)});
 if(r.status!==201||r.body?.account?.accountId!==accountId||next.status!=='PENDING'||next.tokenVersion!==old.tokenVersion+1||next.password===old.password)stop('Re-registration contract failed');
 if(Date.now()>=a.expiry-5000)stop('Old OTP expired before version test');
 const v=await verify(a,a.code), after=await account(),c=await challenge(a.id);
 const rej=check('OTP-012',rejected(v),desc(v));
 const rollback=check('OTP-014',rejected(v)&&!!c&&!c.usedAt&&after.status==='PENDING'&&after.tokenVersion===next.tokenVersion,`account=${safe(after.status)}; usedAt=${c?c.usedAt?'set':'null':'missing'}`);
 if(!rej||!rollback)stop('Old-version verification or rollback failed; no new OTP');
 const b=await issue();if(b.version!==next.tokenVersion)stop('New OTP version mismatch');
 const vs=await Promise.all([verify(b,b.code),verify(b,b.code)]),good=vs.find(x=>x.status===200);
 const ok=good?await activated(b,good):false;
 check('OTP-013',ok,vs.map(desc).join(' / '));
 check('OTP-021',ok&&vs.filter(x=>x.status===200).length===1&&vs.filter(rejected).length===1,vs.map(desc).join(' / '));
}
async function resend(){
 const a=await issue(),b=await issue();if(a.version!==b.version||a.id===b.id)stop('Resend challenge/version mismatch');
 if(Date.now()>=a.expiry-5000)stop('Old OTP expired before resend test; cannot prove invalidation');
 const x=await challenge(a.id),v=await verify(a,a.code),after=await account();
 check('OTP-017',rejected(v)&&dateValid(x?.invalidatedAt)&&after.status==='PENDING',`${desc(v)}; invalidatedAt=${x?x.invalidatedAt?'set':'null':'missing'}`);
 if(after.status!=='PENDING'||!rejected(v))stop('Old OTP was not rejected; account may be ACTIVE');
 const latest=await verify(b,b.code);check('OTP-018',await activated(b,latest),desc(latest));
}
async function expiry(){
 const c=await issue();const ms=Math.max(0,c.expiry+3000-Date.now());console.log(`Waiting ${Math.ceil(ms/1000)} seconds until OTP expires (local runner).`);await sleep(ms);
 const r=await verify(c,c.code),a=await account(),x=await challenge(c.id);
 check('OTP-004',rejected(r)&&a.status==='PENDING'&&(!x||!x.usedAt),`${desc(r)}; challenge=${x?'present':'TTL removed'}`);
}
async function attempts(){
 const c=await issue(),wrong=String((Number(c.code[0])+1)%10)+c.code.slice(1);const statuses=[];let ok=true;
 for(let i=1;i<=5;i++){
  if(Date.now()>=c.expiry-5000)stop('OTP expired before attempt test finished');
  const r=await verify(c,wrong),x=await challenge(c.id);statuses.push(desc(r));
  if(!rejected(r)||x?.attempts!==i||x.usedAt||(await account()).status!=='PENDING'){ok=false;break;}
 }
 if(!ok){check('OTP-019',false,statuses.join(' / '),'Wrong-attempt counter or response mismatch');return;}
 if(Date.now()>=c.expiry-5000)stop('OTP expired before final correct attempt');
 const r=await verify(c,c.code),x=await challenge(c.id),a=await account();statuses.push(desc(r));
 check('OTP-019',rejected(r)&&x?.attempts===5&&!x.usedAt&&a.status==='PENDING',statuses.join(' / '));
}
function csv(rows){const keys=['id','name','expected','actual','status','detail'];return keys.join(',')+'\r\n'+rows.map(r=>keys.map(k=>'"'+String(r[k]??'').replaceAll('"','""')+'"').join(',')).join('\r\n')+'\r\n';}
try{await initialize();await ({Version:version,Resend:resend,Expiry:expiry,Attempts:attempts}[scenario])();}
catch(e){if(!blocker)blocker='Runner error: '+safe(e?.name)+' / '+(typeof e?.code==='number'?e.code:safe(e?.code));console.error('BLOCKED: '+blocker);}
finally{
 rl?.close();
 const deliveries=setup.filter(x=>x.step==='delivery state');if(deliveries.length)check('OTP-DB-004',deliveries.every(x=>x.actual==='SENT'),deliveries.map(x=>x.actual).join(' / '),'Provider acceptance state, not proof of handset delivery');
 if(accountId&&db){try{finalState=safe((await account()).status);}catch{}}
 if(client)try{await client.close();}catch{}
 for(const [id] of selected())if(!results.some(r=>r.id===id))mark(id,'SKIP','Not executed',blocker||'Prerequisite unavailable');
 const summary={total:results.length,pass:results.filter(x=>x.status==='PASS').length,fail:results.filter(x=>x.status==='FAIL').length,skip:results.filter(x=>x.status==='SKIP').length};
 const out=join(here,'reports',runId);mkdirSync(out,{recursive:true});
 writeFileSync(join(out,'report.json'),JSON.stringify({suite:'SHMS S1 OTP regression',scenario,runId,startedAt,finishedAt:now(),testAccountId:accountId||null,finalState,blocker:blocker||null,summary,setup,results},null,2));
 writeFileSync(join(out,'report.csv'),'\uFEFF'+csv(results));console.log('SUMMARY '+JSON.stringify(summary));console.log('Account state: '+finalState);console.log('Report: '+out);
 if(blocker||summary.fail||results.some(r=>r.status==='SKIP'&&r.id!=='PAT-DB-001'))process.exitCode=1;
}
