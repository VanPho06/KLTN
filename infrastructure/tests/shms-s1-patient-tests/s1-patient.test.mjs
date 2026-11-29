import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';

const root = process.cwd(), here = dirname(fileURLToPath(import.meta.url));
const base = 'http://localhost:3000', direct = 'http://localhost:3001';
const phone = process.env.SHMS_PATIENT_TEST_PHONE ?? '';
delete process.env.SHMS_PATIENT_TEST_PHONE;
const sendOtp = process.argv.includes('--send-otp');
const resumeIndex = process.argv.indexOf('--resume');
const resume = resumeIndex < 0 ? '' : process.argv[resumeIndex+1] ?? '';
const idPattern = /^[a-f0-9]{24}$/i;
const results = [], checks = [], dbDiagnostics = [];
const runId = new Date().toISOString().replace(/[:.]/g,'-')+'-'+randomBytes(3).toString('hex');
const startedAt = new Date().toISOString();
let mongoClient, mongoDb, ObjectId;
let accountId = '', dbName = '', challengeId = '', blocked = '', sessionCookie = '', account, pendingReady = false;
const password1 = 'T!'+randomBytes(18).toString('hex'), password2 = 'T!'+randomBytes(18).toString('hex');
const cases = [
 ['PAT-001','New patient registration','201; PATIENT PENDING'],
 ['PAT-002','Invalid phone','400 INVALID_REGISTRATION_INPUT'],
 ['PAT-003','Short password','400 INVALID_REGISTRATION_INPUT'],
 ['PAT-004','Missing password','400 VALIDATION_ERROR'],
 ['PAT-005','Repeat pending registration','201; same account; tokenVersion +1'],
 ['PAT-006','Duplicate active registration','409 PHONE_ALREADY_REGISTERED'],
 ['PAT-007','Pending account login','401 INVALID_CREDENTIALS'],
 ['PAT-008','Password exceeds 72 UTF-8 bytes','400 INVALID_REGISTRATION_INPUT'],
 ['OTP-001','Request real OTP','202; challengeId; future expiry'],
 ['OTP-002','Unknown account OTP request','400 PHONE_VERIFICATION_NOT_ALLOWED'],
 ['OTP-003','Wrong OTP','400 INVALID_OR_EXPIRED_OTP'],
 ['OTP-004','Expired OTP','400 INVALID_OR_EXPIRED_OTP'],
 ['OTP-005','Correct OTP','200; same account ACTIVE'],
 ['OTP-006','Replay used OTP','400 INVALID_OR_EXPIRED_OTP'],
 ['OTP-007','Immediate resend','429 OTP_RATE_LIMITED; Retry-After'],
 ['OTP-008','Login after verification','200; PATIENT; /me ACTIVE; logout 204'],
 ['OTP-009','Invalid OTP request phone','400 VALIDATION_ERROR'],
 ['OTP-010','Malformed OTP code','400 VALIDATION_ERROR'],
 ['OTP-011','Unknown challenge','400 INVALID_OR_EXPIRED_OTP']
];
const dbCases = [
 ['PAT-DB-001','Pending account persisted','One PATIENT PENDING account; bcrypt hash; correct tokenVersion'],
 ['PAT-DB-002','Pending re-registration persisted','Same account; changed password hash; tokenVersion +1'],
 ['OTP-DB-001','OTP challenge persisted','Correct binding; HMAC hash; unused; attempts 0; expiry; version'],
 ['OTP-DB-002','Failed OTP attempt persisted','Attempts +1; account still PENDING'],
 ['OTP-DB-003','Activation transaction persisted','Account ACTIVE; verifiedAt; challenge usedAt']
];
function add(target, catalogue, id, status, actual, detail='') {
 if(target.some(x=>x.id===id)) throw new Error('Duplicate result');
 const [,name,expected] = catalogue.find(x=>x[0]===id);
 const row={id,name,expected,actual,status,detail}; target.push(row);
 console.log(`${status.padEnd(4)} ${id} ${actual} | ${name}${detail?' | '+detail:''}`);
}
const mark=(id,status,actual,detail)=>add(results,cases,id,status,actual,detail);
const dbmark=(id,status,actual,detail)=>add(checks,dbCases,id,status,actual,detail);
const skip=(id,why)=>mark(id,'SKIP','Not executed',why);
const dbskip=(id,why)=>dbmark(id,'SKIP','Not executed',why);
function safeCode(body) { const x=body?.error?.code; return typeof x==='string'&&/^[A-Z0-9_]{1,80}$/.test(x)?x:''; }
async function request(path,body,opts={}) {
 const headers={Accept:'application/json',...(body!==undefined?{'Content-Type':'application/json'}:{}),...opts.headers};
 try {
  const r=await fetch((opts.direct?direct:base)+path,{method:opts.method??(body===undefined?'GET':'POST'),headers,body:body===undefined?undefined:JSON.stringify(body),redirect:'manual',signal:AbortSignal.timeout(12000)});
  const raw=await r.text(); let json=null; try{json=JSON.parse(raw)}catch{}
  return {status:r.status,body:json,code:safeCode(json),headers:r.headers,empty:raw.length===0};
 } catch { return {status:0,body:null,code:'REQUEST_FAILED',headers:new Headers(),empty:false}; }
}
const actual=r=>`${r.status}${r.code?' '+r.code:''}`;
function test(id,r,expected,code='',extra=true,detail='') {
 const ok=r.status===expected&&(!code||r.code===code)&&extra;
 mark(id,ok?'PASS':'FAIL',actual(r),ok?detail:'Expected contract not met'+(detail?': '+detail:'')); return ok;
}
// Use the installed S1 MongoDB driver directly. No shell/--eval or new dependencies.
function dbDiagnostic(stage, error) {
 const safe = v => typeof v === 'string' && /^[A-Za-z0-9_]+$/.test(v) ? v : 'NONE';
 const name = safe(error?.name);
 const code = typeof error?.code === 'number' ? String(error.code) : safe(error?.code);
 const detail = `driver=direct stage=${stage} name=${name} code=${code}`;
 dbDiagnostics.push(detail); console.error('MongoDB read diagnostic: '+detail);
}
async function connectReadOnly() {
 try {
  const service = join(root,'services','identity-patient-service');
  const requireS1 = createRequire(join(service,'package.json'));
  const { MongoClient, ObjectId: DriverObjectId } = requireS1('mongoose').mongo;
  ObjectId = DriverObjectId;
  const dotenv = requireS1('dotenv');
  // Match dotenv/config precedence used by the local S1 service.
  const uri = process.env.MONGODB_URI ?? dotenv.parse(readFileSync(join(service,'.env'))).MONGODB_URI;
  if (!uri) { const e = new Error(); e.name='MissingMongoUri'; throw e; }
  mongoClient = new MongoClient(uri,{serverSelectionTimeoutMS:8000,connectTimeoutMS:8000,socketTimeoutMS:15000,readPreference:'primary'});
  await mongoClient.connect();
  mongoDb = mongoClient.db();
  if (mongoDb.databaseName !== dbName) { const e = new Error(); e.name='DatabaseNameMismatch'; throw e; }
  await mongoDb.command({ping:1});
  console.log('MongoDB direct read connection ready.');
 } catch(error) { dbDiagnostic('connect',error); throw new Error('MongoDB read unavailable'); }
}
async function readOnly(stage, operation) {
 for(let attempt=1; attempt<=2; attempt++) {
  try { return await operation(); }
  catch(error) { dbDiagnostic(`${stage}_${attempt}`,error); }
 }
 throw new Error('MongoDB read unavailable');
}
const readAccount = p => readOnly('account',async()=>{
 const rows = await mongoDb.collection('user_accounts').find({phone:p},{projection:{accountType:1,status:1,tokenVersion:1,password:1,verifiedAt:1,patientId:1},maxTimeMS:10000}).limit(2).toArray();
 return rows.map(x=>({id:x._id.toHexString(),type:x.accountType,status:x.status,version:x.tokenVersion,hash:x.password,verifiedAt:x.verifiedAt??null,patientId:x.patientId?.toHexString()??null}));
});
const readChallenge = id => readOnly('challenge',async()=>{
 const x = await mongoDb.collection('otp_challenges').findOne({_id:new ObjectId(id)},{projection:{accountId:1,accountTokenVersion:1,targetNormalized:1,targetType:1,purpose:1,codeHash:1,attempts:1,maxAttempts:1,usedAt:1,expiresAt:1},maxTimeMS:10000});
 return x?{accountId:x.accountId?.toHexString(),version:x.accountTokenVersion,target:x.targetNormalized,targetType:x.targetType,purpose:x.purpose,hash:x.codeHash,attempts:x.attempts,maxAttempts:x.maxAttempts,usedAt:x.usedAt??null,expiresAt:x.expiresAt}:null;
});
const bcryptHash=x=>typeof x==='string'&&/^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/.test(x);
const noSecrets=x=>x&&typeof x==='object'&&!['password','passwordHash','refreshToken','codeHash','otp','code'].some(k=>Object.hasOwn(x,k));
const register=(p,password)=>request('/auth/register',{phone:p,password});
const login=password=>request('/auth/login',{identifier:{type:'PHONE',value:phone},password,deviceName:'SHMS patient test'});
const validRegistration=(r)=>r.body?.account?.accountType==='PATIENT'&&r.body.account.status==='PENDING'&&idPattern.test(r.body.account.accountId??'')&&Number.isSafeInteger(r.body.account.tokenVersion)&&noSecrets(r.body.account)&&noSecrets(r.body);
const verify=(id,code)=>request('/auth/phone-verification/verify',{challengeId:id,code});
async function main(){
 if(!/^0\d{9}$/.test(phone)|| (resume&&!idPattern.test(resume))) throw new Error('Invalid test input');
 const ready=await request('/health/ready',undefined,{direct:true});
 if(ready.status!==200||ready.body?.status!=='ready'||!/^[A-Za-z0-9_-]+$/.test(ready.body?.database??'')) throw new Error('S1 readiness failed');
 dbName=ready.body.database;
 const gateway=await request('/health/live'); if(gateway.status!==200||gateway.body?.service!=='api-gateway')throw new Error('Gateway readiness failed');
 await connectReadOnly();
 let existing=await readAccount(phone);
 if(existing.length>1)throw new Error('Duplicate phone records; stop for safety');
 if(existing.length&&(!resume||existing[0].id!==resume||existing[0].type!=='PATIENT'||existing[0].status!=='PENDING'))throw new Error('Phone already exists; use unused test phone or explicit matching PENDING resume ID');
 if(resume&&!existing.length)throw new Error('Resume account not found');
 // Negative registration requests cannot create accounts: phone invalid, or invalid password/body on dedicated test phone.
 test('PAT-002',await register('123',password1),400,'INVALID_REGISTRATION_INPUT');
 test('PAT-003',await register(phone,'short'),400,'INVALID_REGISTRATION_INPUT');
 test('PAT-004',await request('/auth/register',{phone}),400,'VALIDATION_ERROR');
 test('PAT-008',await register(phone,'é'.repeat(37)),400,'INVALID_REGISTRATION_INPUT');
 // Abort if unexpected success created an account in negative cases.
 const afterNeg=await readAccount(phone); if(afterNeg.length!==existing.length|| (existing.length&&(afterNeg[0].hash!==existing[0].hash||afterNeg[0].version!==existing[0].version||afterNeg[0].status!==existing[0].status)))throw new Error('Negative registration changed account; stopped for safety');
 if(resume){accountId=resume; account=existing[0]; skip('PAT-001','Explicit resume of existing test account');dbskip('PAT-DB-001','Fresh registration not executed');}
 else {
  const r=await register(phone,password1); const ok=test('PAT-001',r,201,'',validRegistration(r)&&r.body.account.tokenVersion===0);
  if(ok){accountId=r.body.account.accountId; console.log('Test account ID (from API; verify in DB before resume): '+accountId);}
  const rows=await readAccount(phone); if(rows.length===1&&rows[0].type==='PATIENT'&&rows[0].status==='PENDING'&&rows[0].id===accountId){account=rows[0];}
  if(!ok||!account)throw new Error('Fresh registration failed; dependent tests blocked');
  console.log('Test account ID (for explicit resume): '+accountId);
  const dbok=rows.length===1&&accountId===r.body.account.accountId&&bcryptHash(account.hash)&&account.version===0&&!account.verifiedAt;
  dbmark('PAT-DB-001',dbok?'PASS':'FAIL',dbok?'Persisted':'Mismatch'); if(!dbok)throw new Error('Registration database contract failed');
 }
 const r2=await register(phone,password2); const next=await readAccount(phone); const updated=next[0];
 const ok2=test('PAT-005',r2,201,'',validRegistration(r2)&&r2.body.account.accountId===accountId&&r2.body.account.tokenVersion===account.version+1);
 const dbok2=next.length===1&&updated?.id===accountId&&updated.type==='PATIENT'&&updated.status==='PENDING'&&bcryptHash(updated.hash)&&updated.hash!==account.hash&&updated.version===account.version+1&&!updated.verifiedAt;
 dbmark('PAT-DB-002',dbok2?'PASS':'FAIL',dbok2?'Persisted':'Mismatch');
 if(!ok2||!dbok2)throw new Error('Pending re-registration failed; dependent tests blocked'); account=updated;
 pendingReady=test('PAT-007',await login(password2),401,'INVALID_CREDENTIALS');
 // Select an unused number for negative request; never send a positive OTP to a random number.
 const candidate='0000000000'; // App-format-valid, non-routable placeholder; never use a random real subscriber number.
 const absent=candidate!==phone&&!(await readAccount(candidate)).length?candidate:'';
 if(absent)test('OTP-002',await request('/auth/phone-verification/request',{phone:absent}),400,'PHONE_VERIFICATION_NOT_ALLOWED');else skip('OTP-002','No verified unused number found');
 test('OTP-009',await request('/auth/phone-verification/request',{phone:'123'}),400,'VALIDATION_ERROR');
 test('OTP-010',await verify(randomBytes(12).toString('hex'),'abc'),400,'VALIDATION_ERROR');
 test('OTP-011',await verify(randomBytes(12).toString('hex'),'000000'),400,'INVALID_OR_EXPIRED_OTP');
 if(!sendOtp||!pendingReady){blocked=!sendOtp?'Real OTP disabled (use -SendOtp with owned test phone)':'Pending login did not reject';return;}
 const req=await request('/auth/phone-verification/request',{phone});
 const expiry=Date.parse(req.body?.data?.expiresAt??'');
 const reqOK=test('OTP-001',req,202,'',idPattern.test(req.body?.data?.challengeId??'')&&expiry>Date.now()&&expiry<=Date.now()+310000&&noSecrets(req.body?.data)&&noSecrets(req.body));
 if(!reqOK){blocked='OTP request failed; inspect S1 logs (do not share OTP/phone)';return;}
 challengeId=req.body.data.challengeId;
 const c=await readChallenge(challengeId);
 const cb=!!c&&c.accountId===accountId&&c.version===account.version&&c.target===phone&&c.targetType==='PHONE'&&c.purpose==='VERIFY_ACCOUNT'&&/^[a-f0-9]{64}$/i.test(c.hash??'')&&c.attempts===0&&c.maxAttempts===5&&!c.usedAt&&Math.abs(Date.parse(c.expiresAt)-expiry)<1000;
 dbmark('OTP-DB-001',cb?'PASS':'FAIL',cb?'Persisted':'Mismatch');
 if(!cb){blocked='OTP database contract failed';return;}
 // Immediate second request checks server cooldown; it may send another SMS if cooldown is broken.
 const repeat=await request('/auth/phone-verification/request',{phone});
 test('OTP-007',repeat,429,'OTP_RATE_LIMITED',Number(repeat.headers.get('retry-after'))>0);
 if(repeat.status!==429){blocked='Resend guard failed; no further OTP operations';return;}
 const rl=createInterface({input:stdin,output:stdout}); let code='';
 try{code=(await rl.question('Enter the received 6-digit OTP locally (blank to skip): ')).trim();}finally{rl.close();}
 if(!/^\d{6}$/.test(code)){blocked='OTP not entered or invalid format';return;}
 if(Date.now()>=expiry-3000){blocked='OTP expired or too close to expiry; use fresh run';return;}
 const wrong=(Number(code[0])+1)%10+code.slice(1);
 const bad=test('OTP-003',await verify(challengeId,wrong),400,'INVALID_OR_EXPIRED_OTP');
 const c2=await readChallenge(challengeId), a2=(await readAccount(phone))[0];
 const badDB=c2?.attempts===1&&!c2.usedAt&&a2?.id===accountId&&a2.status==='PENDING';
 dbmark('OTP-DB-002',badDB?'PASS':'FAIL',badDB?'Persisted':'Mismatch');
 if(!bad||!badDB){blocked='Wrong OTP contract failed; stop activation';return;}
 const v=await verify(challengeId,code); const vOK=test('OTP-005',v,200,'',v.body?.data?.accountId===accountId&&v.body.data.status==='ACTIVE'&&noSecrets(v.body.data));
 if(!vOK){blocked='Correct OTP verification failed';return;}
 const c3=await readChallenge(challengeId), a3=(await readAccount(phone))[0];
 const actDB=a3?.id===accountId&&a3.status==='ACTIVE'&&Number.isFinite(Date.parse(a3.verifiedAt))&&c3?.accountId===accountId&&Number.isFinite(Date.parse(c3.usedAt));
 dbmark('OTP-DB-003',actDB?'PASS':'FAIL',actDB?'Persisted':'Mismatch');
 test('OTP-006',await verify(challengeId,code),400,'INVALID_OR_EXPIRED_OTP'); code='';
 const lr=await login(password2); let loginOk=lr.status===200&&lr.body?.account?.accountId===accountId&&lr.body.account.accountType==='PATIENT'&&typeof lr.body.accessToken==='string'&&lr.body.accessToken.split('.').length===3&&!Object.hasOwn(lr.body,'refreshToken');
 const cookies=lr.headers.getSetCookie(); const cookie=cookies.find(x=>/^shms_rt=/.test(x));
 if(cookie)sessionCookie=cookie.split(';')[0];
 if(loginOk){const me=await request('/auth/me',undefined,{headers:{Authorization:'Bearer '+lr.body.accessToken}}); loginOk=me.status===200&&me.body?.account?.accountId===accountId&&me.body.account.accountType==='PATIENT'&&me.body.account.status==='ACTIVE';}
 let logoutOK=false;if(sessionCookie){const lo=await request('/auth/logout',{}, {headers:{Cookie:sessionCookie}});logoutOK=lo.status===204; if(logoutOK)sessionCookie='';}
 test('OTP-008',lr,200,'',loginOk&&logoutOK,'Patient login, /me, logout');
 test('PAT-006',await register(phone,password1),409,'PHONE_ALREADY_REGISTERED');
}
function csv(rows){const keys=['id','name','expected','actual','status','detail'];return keys.join(',')+'\r\n'+rows.map(r=>keys.map(k=>'"'+String(r[k]??'').replaceAll('"','""')+'"').join(',')).join('\r\n')+'\r\n';}
const esc=v=>String(v??'').replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]));
function summary(rows){return {total:rows.length,pass:rows.filter(x=>x.status==='PASS').length,fail:rows.filter(x=>x.status==='FAIL').length,skip:rows.filter(x=>x.status==='SKIP').length};}
try{await main();}catch(e){blocked=e instanceof Error&&/^(Invalid test input|S1 readiness failed|Gateway readiness failed|MongoDB read unavailable|MongoDB read response unavailable|Duplicate phone records; stop for safety|Phone already exists; use unused test phone or explicit matching PENDING resume ID|Resume account not found|Negative registration changed account; stopped for safety|Fresh registration failed; dependent tests blocked|Registration database contract failed|Pending re-registration failed; dependent tests blocked)$/.test(e.message)?e.message:'Unexpected test runner error (inspect locally)'; console.error('BLOCKED: '+blocked);}
finally {
 if(mongoClient) { try { await mongoClient.close(); } catch(error) { dbDiagnostic('close',error); } }
 if(sessionCookie)await request('/auth/logout',{}, {headers:{Cookie:sessionCookie}});
 for(const [id] of cases)if(!results.some(x=>x.id===id))skip(id,id==='OTP-004'?'Expiry requires a separate dedicated fixture or 5-minute real OTP run':blocked||'Prerequisite unavailable');
 for(const [id] of dbCases)if(!checks.some(x=>x.id===id))dbskip(id,blocked||'Prerequisite unavailable');
 results.sort((a,b)=>cases.findIndex(x=>x[0]===a.id)-cases.findIndex(x=>x[0]===b.id));
 checks.sort((a,b)=>dbCases.findIndex(x=>x[0]===a.id)-dbCases.findIndex(x=>x[0]===b.id));
 const git=spawnSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8',timeout:5000});
 const report={suite:'SHMS S1 Patient & OTP',runId,startedAt,finishedAt:new Date().toISOString(),commit:git.status===0?git.stdout.trim():null,mode:sendOtp?'real-otp':'no-sms',testAccountId:accountId||null,blocker:blocked||null,databaseDiagnostics:dbDiagnostics,summary:summary(results),databaseSummary:summary(checks),results,databaseChecks:checks};
 const out=join(here,'reports',runId);mkdirSync(out,{recursive:true});writeFileSync(join(out,'report.json'),JSON.stringify(report,null,2));writeFileSync(join(out,'report.csv'),'\uFEFF'+csv(results));writeFileSync(join(out,'database.csv'),'\uFEFF'+csv(checks));
 const table=rows=>'<table><thead><tr>'+['ID','Name','Expected','Actual','Status','Detail'].map(x=>`<th>${x}</th>`).join('')+'</tr></thead><tbody>'+rows.map(r=>`<tr>${['id','name','expected','actual','status','detail'].map(k=>`<td class="${k==='status'?r.status:''}">${esc(r[k])}</td>`).join('')}</tr>`).join('')+'</tbody></table>';
 writeFileSync(join(out,'report.html'),`<!doctype html><html lang="en"><meta charset="utf-8"><title>SHMS Patient Test Report</title><style>body{font:15px system-ui;margin:32px;color:#172033}table{border-collapse:collapse;width:100%;margin-bottom:24px}th,td{padding:10px;border-bottom:1px solid #ddd;text-align:left}th{background:#e9eef5}.PASS{color:#16753c;font-weight:bold}.FAIL{color:#b42318;font-weight:bold}.SKIP{color:#775a13}p{line-height:1.6}</style><h1>SHMS S1 Patient &amp; OTP</h1><p>${esc(startedAt)} | ${esc(report.mode)} | Commit ${esc(report.commit)}</p><h2>API: ${esc(JSON.stringify(report.summary))}</h2><p>Blocker: ${esc(blocked||'None')} | Test account ID: ${esc(accountId||'None')}</p>${table(results)}<h2>Database: ${esc(JSON.stringify(report.databaseSummary))}</h2>${table(checks)}</html>`);
 console.log('API '+JSON.stringify(report.summary));console.log('DB '+JSON.stringify(report.databaseSummary));console.log('Report: '+out);
 if(results.some(x=>x.status==='FAIL')||checks.some(x=>x.status==='FAIL')||(!accountId)||(!pendingReady)|| (blocked&&!blocked.startsWith('Real OTP disabled'))|| (sendOtp&&!results.some(x=>x.id==='OTP-005'&&x.status==='PASS')))process.exitCode=1;
}
