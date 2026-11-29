import { randomUUID, createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const SOURCE = 'fc102591252a33552200ef1fd453c6ed842b832d';
const root = dirname(fileURLToPath(import.meta.url));
const startedAt = new Date().toISOString();
const runId = randomUUID();
const cases = [
 ['IAM-001','S1 liveness','200; service identity-patient; status ok'],
 ['IAM-002','S1 database readiness','200; status ready; database name'],
 ['IAM-003','Gateway liveness','200; service api-gateway; status ok'],
 ['IAM-004','Missing access token','401 AUTHENTICATION_REQUIRED'],
 ['IAM-005','Invalid access token','401 INVALID_ACCESS_TOKEN'],
 ['IAM-006','Internal route not exposed','404 ROUTE_NOT_FOUND'],
 ['IAM-007','Valid staff login','200; JWT; STAFF; no refresh token in JSON'],
 ['IAM-008','Refresh cookie attributes','HttpOnly; Path=/; SameSite=Lax; future expiry; local HTTP cookie'],
 ['IAM-009','Authenticated account','200; matching accountId; STAFF ACTIVE; staffId'],
 ['IAM-010','Missing login fields','400 VALIDATION_ERROR'],
 ['IAM-011','Invalid identifier type','400 VALIDATION_ERROR'],
 ['IAM-012','Unknown account','401 INVALID_CREDENTIALS'],
 ['IAM-013','Wrong password (one attempt)','401 INVALID_CREDENTIALS'],
 ['IAM-014','Disallowed origin','403 ORIGIN_NOT_ALLOWED'],
 ['IAM-015','Refresh valid session','200; valid JWT; same account; cookie returned; no refresh token in JSON'],
 ['IAM-016','Refresh rotation','New cookie value; original expiry unchanged'],
 ['IAM-017','Replay old refresh token','401 INVALID_REFRESH_SESSION'],
 ['IAM-018','Refresh without cookie','401 INVALID_REFRESH_SESSION'],
 ['IAM-019','Invalid refresh body','400 VALIDATION_ERROR'],
 ['IAM-020','Logout','204; cookie expired; empty body'],
 ['IAM-021','Replay revoked refresh token','401 INVALID_REFRESH_SESSION'],
];
const results = new Map();
const issuedCookies = new Map();
let cleanup = 'Not needed';
let cfg, gateway, s1, dbName, accountId, staffId, accessToken, oldCookie, newCookie, latestCookie, dbEvidence;
const knownCodes = new Set(['AUTHENTICATION_REQUIRED','INVALID_ACCESS_TOKEN','ACCESS_TOKEN_EXPIRED','ROUTE_NOT_FOUND','VALIDATION_ERROR','INVALID_CREDENTIALS','ORIGIN_NOT_ALLOWED','INVALID_REFRESH_SESSION','TOO_MANY_REQUESTS','INTERNAL_ERROR','UPSTREAM_UNAVAILABLE','FORBIDDEN']);
const id = x => typeof x === 'string' && /^[a-f0-9]{24}$/i.test(x);
const jwt = x => typeof x === 'string' && /^[\w-]+\.[\w-]+\.[\w-]+$/.test(x);
const hash = x => createHash('sha256').update(x, 'utf8').digest('hex');
function noSecrets(body) {
 if (!body || typeof body !== 'object') return true;
 return !Object.entries(body).some(([k,v]) => /^(password|passwordHash|refreshToken|tokenHash|refreshTokenHash|refreshTokenExpiresAt)$/i.test(k) || (v && typeof v === 'object' && !noSecrets(v)));
}
function loginShape(b) {return id(b?.account?.accountId) && b.account.accountType === 'STAFF' && jwt(b.accessToken) && b.tokenType === 'Bearer' && Number.isInteger(b.expiresIn) && b.expiresIn > 0 && noSecrets(b);}
function cookieFrom(r) {
 const line = r.cookies.find(x => /^(?:shms_rt|__Host-shms_rt)=/.test(x));
 if (!line) return null;
 const [pair,...attrs] = line.split(';').map(x=>x.trim());
 const sep = pair.indexOf('=');
 const name = pair.slice(0,sep), value = pair.slice(sep+1);
 const options = Object.fromEntries(attrs.map(a => {const i=a.indexOf('=');return i<0?[a.toLowerCase(),true]:[a.slice(0,i).toLowerCase(),a.slice(i+1)];}));
 return {name,value,options,expires:Date.parse(options.expires??'')};
}
function usable(c){return c?.name==='shms_rt' && /^[A-Za-z0-9_-]{43}$/.test(c.value);}
function cookieAttrs(c){return usable(c) && c.options.httponly===true && c.options.path==='/' && String(c.options.samesite).toLowerCase()==='lax' && !('secure' in c.options) && !('domain' in c.options) && c.expires>Date.now();}
function cookieHeader(c){return `${c.name}=${c.value}`;}
function auth(){return {Authorization:`Bearer ${accessToken}`};}
async function req(base,path,{method='GET',body,headers={},cookie}={}){
 const h={Accept:'application/json',...headers};
 if(body!==undefined)h['Content-Type']='application/json';
 if(cookie)h.Cookie=cookieHeader(cookie);
 try{
  const r=await fetch(base+path,{method,headers:h,body:body===undefined?undefined:JSON.stringify(body),redirect:'manual',signal:AbortSignal.timeout(15000)});
  const raw=await r.text(); let data=null; try{data=JSON.parse(raw);}catch{}
  const result={status:r.status,data,cookies:r.headers.getSetCookie(),empty:raw.length===0,code:knownCodes.has(data?.error?.code)?data.error.code:(data?.error?.code?'UNRECOGNIZED_CODE':null)};
  if(path==='/auth/login'||path==='/auth/refresh'){const c=cookieFrom(result);if(usable(c))issuedCookies.set(c.value,c);}
  return result;
 }catch(e){return {status:0,data:null,cookies:[],empty:false,code:e?.name==='TimeoutError'?'TIMEOUT':'CONNECTION_ERROR'};}
}
function add(testId,status,actual,detail){
 const def=cases.find(c=>c[0]===testId); const row={id:testId,name:def[1],expected:def[2],actual,detail,status};results.set(testId,row);
 console.log(`${status.padEnd(7)} ${testId} | ${actual} | ${detail}`);
}
function check(testId,r,expected,condition=true,detail='Response contract',code){
 const good=r.status===expected && Boolean(condition) && (code===undefined||r.code===code) && noSecrets(r.data);
 add(testId,good?'PASS':'FAIL',`${r.status||'NO_HTTP'}${r.code?' '+r.code:''}`,good?detail:`Expected contract not met: ${detail}`);return good;
}
function skip(testId,why){add(testId,'SKIP','Not executed',why);}
function dbCheck(){
 if(!cfg.checkMongo)return {status:'SKIP',detail:'Optional MongoDB check not requested'};
 if(!id(accountId)||!usable(newCookie)||!usable(oldCookie)||!dbName||!/^[A-Za-z0-9_-]{1,64}$/.test(dbName)||results.get('IAM-020')?.status!=='PASS')return {status:'SKIP',detail:'Login, rotation, logout or database name unavailable'};
 const oldHash=hash(oldCookie.value),newHash=hash(newCookie.value);
 // Read-only Mongo query; only booleans are emitted. No account data or token hashes in report.
 const code=`const d=db.getSiblingDB(${JSON.stringify(dbName)});const a=d.user_accounts.findOne({_id:ObjectId(${JSON.stringify(accountId)})},{accountType:1,status:1,staffId:1,tokenVersion:1});const q=d.getCollection('refresh-sessions');const s=q.findOne({accountId:ObjectId(${JSON.stringify(accountId)}),tokenHash:${JSON.stringify(newHash)}},{revokedAt:1,revokeReason:1,tokenVersion:1,expiresAt:1,issuedAt:1});print(JSON.stringify({accountActive:!!a&&a.accountType==='STAFF'&&a.status==='ACTIVE'&&String(a.staffId)===${JSON.stringify(staffId??'')},rotatedOldHashAbsent:q.countDocuments({accountId:ObjectId(${JSON.stringify(accountId)}),tokenHash:${JSON.stringify(oldHash)}})===0,hashedSessionFound:!!s,sessionRevoked:!!s&&s.revokedAt instanceof Date&&s.revokeReason==='LOGOUT',tokenVersionMatches:!!a&&!!s&&a.tokenVersion===s.tokenVersion,sessionDatesValid:!!s&&s.expiresAt>s.issuedAt}));`;
 const p=spawnSync('docker',['compose','exec','-T','mongo','mongosh','--quiet','--eval',code],{encoding:'utf8',timeout:30000,windowsHide:true});
 if(p.status!==0)return {status:'BLOCKED',detail:'Docker/mongosh read-only query unavailable. Run from SHMS root with Mongo access.'};
 try{const line=p.stdout.trim().split(/\r?\n/).findLast(x=>x.startsWith('{'));const checks=JSON.parse(line);const pass=Object.values(checks).every(x=>x===true);return {status:pass?'PASS':'FAIL',detail:'Read-only session/account checks',checks};}catch{return {status:'BLOCKED',detail:'Mongo output could not be parsed safely'};}
}
async function run(){
 const r1=await req(s1,'/health');check('IAM-001',r1,200,r1.data?.service==='identity-patient'&&r1.data?.status==='ok','S1 liveness');
 const r2=await req(s1,'/health/ready');dbName=r2.data?.database;check('IAM-002',r2,200,r2.data?.status==='ready'&&typeof dbName==='string'&&dbName.length>0,'MongoDB readiness');
 const r3=await req(gateway,'/health/live');check('IAM-003',r3,200,r3.data?.status==='ok'&&r3.data?.service==='api-gateway','Gateway liveness');
 if(!r1.status||!r3.status){for(const [i] of cases.slice(3))skip(i,'S1 or Gateway unreachable');return;}
 check('IAM-004',await req(gateway,'/auth/me'),401,true,'Missing token rejected','AUTHENTICATION_REQUIRED');
 check('IAM-005',await req(gateway,'/auth/me',{headers:{Authorization:'Bearer invalid-token'}}),401,true,'Malformed token rejected','INVALID_ACCESS_TOKEN');
 check('IAM-006',await req(gateway,'/internal/s4/staff/verify',{method:'POST'}),404,true,'Internal route hidden','ROUTE_NOT_FOUND');
 const login=await req(gateway,'/auth/login',{method:'POST',body:{identifier:{type:cfg.identifierType,value:cfg.identifier},password:cfg.password,deviceName:'SHMS Functional Testing'}});
 oldCookie=cookieFrom(login);latestCookie=usable(oldCookie)?oldCookie:null;
 const loginOk=check('IAM-007',login,200,loginShape(login.data),'Login response, JWT and STAFF contract');
 if(loginOk){accountId=login.data.account.accountId;accessToken=login.data.accessToken;}
 if(login.status===200){add('IAM-008',cookieAttrs(oldCookie)?'PASS':'FAIL',oldCookie?'Cookie returned':'Cookie missing','Cookie flags, local HTTP policy and future expiry');}else skip('IAM-008','Login did not succeed');
 if(loginOk){const me=await req(gateway,'/auth/me',{headers:auth()});staffId=me.data?.account?.staffId;check('IAM-009',me,200,me.data?.account?.accountId===accountId&&me.data.account.accountType==='STAFF'&&me.data.account.status==='ACTIVE'&&id(staffId),'Account identity and staff linkage');}else skip('IAM-009','Login contract failed');
 check('IAM-010',await req(gateway,'/auth/login',{method:'POST',body:{}}),400,true,'Missing fields','VALIDATION_ERROR');
 check('IAM-011',await req(gateway,'/auth/login',{method:'POST',body:{identifier:{type:'USERNAME',value:'test'},password:'InvalidExample!'}}),400,true,'Unsupported identifier','VALIDATION_ERROR');
 check('IAM-012',await req(gateway,'/auth/login',{method:'POST',body:{identifier:{type:'EMAIL',value:`nonexistent-${randomUUID()}@example.com`},password:'InvalidExample!'}}),401,true,'Unknown account rejected','INVALID_CREDENTIALS');
 if(loginOk)check('IAM-014',await req(gateway,'/auth/me',{headers:{...auth(),Origin:'https://untrusted.example.com'}}),403,true,'Origin guard','ORIGIN_NOT_ALLOWED');else skip('IAM-014','Login contract failed');
 if(loginOk&&usable(oldCookie)){
  const r=await req(gateway,'/auth/refresh',{method:'POST',body:{},cookie:oldCookie});newCookie=cookieFrom(r);if(usable(newCookie))latestCookie=newCookie;
  let valid=loginShape(r.data)&&r.data.account.accountId===accountId&&cookieAttrs(newCookie);
  if(r.status===200&&valid){accessToken=r.data.accessToken;const me=await req(gateway,'/auth/me',{headers:auth()});valid=me.status===200&&me.data?.account?.accountId===accountId&&me.data?.account?.status==='ACTIVE'&&noSecrets(me.data);}
  check('IAM-015',r,200,valid,'Refresh response, new cookie and refreshed /me identity');
  if(r.status===200&&usable(newCookie)){
   const rotated=newCookie.value!==oldCookie.value&&newCookie.expires===oldCookie.expires;
   add('IAM-016',rotated?'PASS':'FAIL','Cookie comparison','Value must change; original expiry must remain unchanged');
   if(newCookie.value!==oldCookie.value)check('IAM-017',await req(gateway,'/auth/refresh',{method:'POST',body:{},cookie:oldCookie}),401,true,'Old token cannot be reused','INVALID_REFRESH_SESSION');else skip('IAM-017','Rotation failed; old token still current');
  }else{skip('IAM-016','No valid rotated cookie');skip('IAM-017','No valid rotated cookie');}
 }else{for(const i of ['IAM-015','IAM-016','IAM-017'])skip(i,'Login or cookie unavailable');}
 check('IAM-018',await req(gateway,'/auth/refresh',{method:'POST',body:{}}),401,true,'Missing cookie','INVALID_REFRESH_SESSION');
 check('IAM-019',await req(gateway,'/auth/refresh',{method:'POST',body:{refreshToken:'invalid'}}),400,true,'Strict empty JSON object','VALIDATION_ERROR');
 if(usable(latestCookie)){
  const r=await req(gateway,'/auth/logout',{method:'POST',body:{},cookie:latestCookie});const c=cookieFrom(r);
  check('IAM-020',r,204,r.empty&&c?.name===latestCookie.name&&c.value===''&&(c.expires<=Date.now()||String(c.options['max-age'])==='0'),'Empty response and cookie cleared');
  check('IAM-021',await req(gateway,'/auth/refresh',{method:'POST',body:{},cookie:latestCookie}),401,true,'Logged-out cookie rejected','INVALID_REFRESH_SESSION');
 }else{skip('IAM-020','No valid session');skip('IAM-021','No valid session');}
 dbEvidence=dbCheck();
 // Wrong-password test is deliberately last, so a lock cannot invalidate other session tests.
 if(!cfg.includeWrongPassword)skip('IAM-013','Opt-in required: one wrong password attempt changes login counters');
 else if(!loginOk)skip('IAM-013','Valid test account not established');
 else {const wrong='SHMS-wrong-'+randomUUID();check('IAM-013',await req(gateway,'/auth/login',{method:'POST',body:{identifier:{type:cfg.identifierType,value:cfg.identifier},password:wrong===cfg.password?wrong+'!':wrong}}),401,true,'One intentional failed attempt','INVALID_CREDENTIALS');}
}
function csvCell(x){return '"'+String(x??'').replaceAll('"','""')+'"';}
function esc(x){return String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
function report(){
 for(const [i] of cases)if(!results.has(i))skip(i,'Execution interrupted or dependency unavailable');
 const rows=cases.map(([i])=>results.get(i)); const passed=rows.filter(r=>r.status==='PASS').length,failed=rows.filter(r=>r.status==='FAIL').length,skipped=rows.length-passed-failed;
 const git=spawnSync('git',['rev-parse','HEAD'],{encoding:'utf8',timeout:5000,windowsHide:true});const localCommit=git.status===0&&/^[a-f0-9]{40}$/.test(git.stdout.trim())?git.stdout.trim():null;
 const dirty=spawnSync('git',['status','--porcelain'],{encoding:'utf8',timeout:5000,windowsHide:true});
 const summary={total:rows.length,passed,failed,skipped,passRateAll:Math.round(passed/rows.length*10000)/100};
 const data={suite:'SHMS S1 authentication',sourceCommit:SOURCE,localCommit,workingTreeDirty:dirty.status===0?Boolean(dirty.stdout.trim()):null,runId,startedAt,finishedAt:new Date().toISOString(),summary,results:rows,cleanup,mongo:dbEvidence??{status:'SKIP',detail:'Not executed'}};
 const dir=join(root,'reports',`${startedAt.replace(/[:.]/g,'-')}-${runId.slice(0,8)}`);mkdirSync(dir,{recursive:true});
 writeFileSync(join(dir,'report.json'),JSON.stringify(data,null,2));
 const fields=['id','name','expected','actual','status','detail'];writeFileSync(join(dir,'report.csv'),'\uFEFF'+[fields.join(','),...rows.map(r=>fields.map(k=>csvCell(r[k])).join(','))].join('\r\n'));
 writeFileSync(join(dir,'report.html'),`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>SHMS S1 Test Report</title><style>body{font:15px system-ui,sans-serif;margin:32px;color:#172b3a;background:#f6f8fa}main{max-width:1200px;margin:auto}h1{margin-bottom:4px}small{color:#536572}section{background:white;padding:20px;margin:18px 0;border:1px solid #dce3e8;border-radius:8px}.stats{display:flex;gap:35px;flex-wrap:wrap}b{font-size:22px}table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:9px;border-bottom:1px solid #e1e7eb;vertical-align:top}th{background:#edf2f6}.PASS{color:#08783f;font-weight:bold}.FAIL{color:#b3202b;font-weight:bold}.SKIP,.BLOCKED{color:#8a5b00;font-weight:bold}pre{white-space:pre-wrap;overflow-wrap:anywhere} @media print{body{margin:0;background:white}section{break-inside:auto}tr{break-inside:avoid}}</style><main><h1>SHMS S1 Authentication Test Report</h1><small>Run ${esc(runId)} | ${esc(startedAt)}</small><section class="stats">${Object.entries(summary).map(([k,v])=>`<div>${esc(k)}<br><b>${esc(v)}</b></div>`).join('')}</section><section><small>Reviewed source: ${SOURCE}<br>Local HEAD: ${esc(localCommit??'unknown')} | Dirty tree: ${esc(data.workingTreeDirty??'unknown')}</small><table><thead><tr>${fields.map(x=>`<th>${esc(x)}</th>`).join('')}</tr></thead><tbody>${rows.map(r=>`<tr>${fields.map(k=>`<td${k==='status'?` class="${r.status}"`:''}>${esc(r[k])}</td>`).join('')}</tr>`).join('')}</tbody></table></section><section><h2>Optional MongoDB verification</h2><pre>${esc(JSON.stringify(data.mongo,null,2))}</pre></section><small>No credentials, raw response bodies, tokens or patient data included. HTTP tests are not full S1 acceptance.</small></main></html>`);
 console.log(`\nTOTAL ${summary.total} | PASS ${passed} | FAIL ${failed} | SKIP ${skipped} | Mongo ${data.mongo.status}`);console.log(`Reports: ${dir}`);
 return failed||data.mongo.status==='FAIL'?1:skipped||(cfg?.checkMongo&&data.mongo.status!=='PASS')?2:0;
}
try{
 let input='';for await(const chunk of process.stdin){input+=chunk;if(input.length>32768)throw Error('INPUT_LIMIT');}
 cfg=JSON.parse(Buffer.from(input.trim(),'base64').toString('utf8'));input='';
 if(!['EMAIL','PHONE'].includes(cfg.identifierType)||typeof cfg.identifier!=='string'||!cfg.identifier.trim()||typeof cfg.password!=='string'||!cfg.password||Buffer.byteLength(cfg.password,'utf8')>72||![cfg.gatewayPort,cfg.s1Port].every(p=>Number.isInteger(p)&&p>0&&p<=65535))throw Error('INVALID_INPUT');
 gateway=`http://127.0.0.1:${cfg.gatewayPort}`;s1=`http://127.0.0.1:${cfg.s1Port}`;
 await run();
}catch{console.error('Test run interrupted: invalid input or unexpected execution error. No raw errors printed to protect credentials.');}
finally{
 // Best-effort revocation of any test cookies if a session-related test failed.
 if(gateway&&issuedCookies.size&&(!results.has('IAM-020')||['IAM-007','IAM-015','IAM-016','IAM-017','IAM-020','IAM-021','IAM-013'].some(i=>results.get(i)?.status==='FAIL'))){
  let ok=true;for(const c of issuedCookies.values()){const r=await req(gateway,'/auth/logout',{method:'POST',body:{},cookie:c});if(r.status!==204)ok=false;}
  cleanup=ok?'Best-effort logout requests accepted':'Best-effort logout incomplete; inspect test sessions';
 }
 if(cfg)cfg.password='';process.exitCode=report();
}
