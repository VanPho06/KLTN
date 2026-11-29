import assert from 'node:assert/strict';
import { randomBytes, randomInt } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';

const here = dirname(fileURLToPath(import.meta.url));
const service = resolve(here, '../../../services/identity-patient-service');
const runId = `${Date.now()}_${randomBytes(6).toString('hex')}`;
const dbName = `shms_s1_otp_test_${runId}`;
const reportDir = join(here, 'reports', runId);
const cases = [
 ['OTP-015','Legacy challenge without accountTokenVersion'],
 ['OTP-016','Explicitly invalidated challenge rejected'],
 ['OTP-020','Failed resend preserves valid previous OTP'],
 ['OTP-022','Concurrent OTP publication: at most one usable challenge'],
 ['OTP-023','PENDING challenge cannot be verified'],
 ['OTP-024','Initial SMS failure leaves unusable challenge'],
 ['OTP-004','Expired challenge rejected'],
 ['OTP-019','Five incorrect attempts then correct OTP rejected'],
 ['OTP-012','Old OTP rejected after re-registration'],
 ['OTP-014','Version mismatch leaves challenge unused'],
 ['OTP-013','New version activates account'],
 ['OTP-021','Concurrent verification consumes once'],
 ['OTP-017','Resend invalidates old challenge'],
 ['OTP-018','Latest OTP activates account'],
 ['OTP-DB-004','Successful sender acceptance stored as SENT'],
 ['OTP-025','Resend does not change account tokenVersion or password'],
];
const rows = []; let mongoose, db, ready = false, blocker = '', cleanup = 'Not connected';
let register, request, verify, protector, accountRepo, otpRepo, verificationRepo, generator;
const need = (ok, label) => { if (!ok) throw new Error(label); };
const safeError = e => e instanceof Error ? e.name : 'UnknownError';
const ownError = e => e instanceof Error && e.constructor === Error && /^[A-Z0-9_ -]{1,100}$/.test(e.message) ? e.message : safeError(e);
const record = (id, status, detail='') => {const name=cases.find(c=>c[0]===id)?.[1] ?? id; rows.push({id,name,status,detail}); console.log(`${status} ${id} | ${name}${detail?' | '+detail:''}`);};
async function check(id, fn) { try { await fn(); record(id,'PASS'); } catch(e) { record(id,'FAIL',ownError(e)); } }
async function rejectAs(promise, name='InvalidPhoneVerificationCodeError') {try {await promise;} catch(e) {need(e?.name===name,`EXPECTED_${name.replace(/([a-z])([A-Z])/g,'$1_$2').toUpperCase()}_GOT_${safeError(e).replace(/([a-z])([A-Z])/g,'$1_$2').toUpperCase()}`);return;} throw new Error('EXPECTED_REJECTION_BUT_SUCCEEDED');}
let phoneCounter = 0;
async function fixture() { const phone = `000${String(++phoneCounter).padStart(7,'0')}`; const password = `Test!${randomBytes(12).toString('hex')}`; const a=await register.execute({phone,password}); need(a.status==='PENDING' && a.tokenVersion===0,'FIXTURE_REGISTRATION_INVALID'); return {phone,id:a.accountId,version:a.tokenVersion}; }
const accounts=()=>db.collection('user_accounts'); const challenges=()=>db.collection('otp_challenges');
const oid = id => new mongoose.Types.ObjectId(id);
const account = f=>accounts().findOne({_id:oid(f.id)});
const challenge = id=>challenges().findOne({_id:oid(id)});
const verifyCode = (id,code)=>verify.execute({challengeId:id,code});
const issue = async(f, senderFn) => { let sent; const sender={send:async input=>{sent=input; if(senderFn) await senderFn(input);}}; const uc=request(sender); const out=await uc.execute({phone:f.phone}); need(sent && out.challengeId===sent.challengeId,'SENDER_BINDING_INVALID'); return {id:out.challengeId,code:sent.code}; };
async function failedIssue(f) { let sent; const uc=request({send:async input=>{sent=input; throw new Error('MOCK_PROVIDER_FAILURE');}}); await rejectAs(uc.execute({phone:f.phone}),'PhoneVerificationDeliveryError'); need(sent,'SENDER_NOT_CALLED'); return {id:sent.challengeId,code:sent.code}; }
function eligibleFilter(f) {return {accountId:oid(f.id),purpose:'VERIFY_ACCOUNT',targetType:'PHONE',accountTokenVersion:f.version,deliveryStatus:'SENT',usedAt:null,invalidatedAt:null,expiresAt:{$gt:new Date()},$expr:{$lt:['$attempts','$maxAttempts']}};}
function gate() {let resolve, reject; const promise=new Promise((a,b)=>{resolve=a;reject=b;}); return {promise,resolve,reject};}
async function bounded(p,ms=12000){let t;try{return await Promise.race([p,new Promise((_,reject)=>{t=setTimeout(()=>reject(new Error('MOCK_BARRIER_TIMEOUT')),ms);})]);}finally{clearTimeout(t);}}
async function load(path) {return import(pathToFileURL(join(service,'dist','src',path+'.js')).href);}
try {
 const req=createRequire(join(service,'package.json'));
 mongoose=req('mongoose'); const dotenv=req('dotenv');
 const env=dotenv.parse(readFileSync(join(service,'.env')));
 const uri=process.env.SHMS_TEST_MONGO_URI || env.MONGODB_URI;
 // Deliberately reject remote, SRV and multi-host URIs. No production database writes.
 need(typeof uri==='string' && /^mongodb:\/\/(?:[^@/?\s]+@)?(?:localhost|127\.0\.0\.1)(?::\d+)?(?:\/[^?\s]*)?(?:\?[^\s]*)?$/.test(uri),'LOCAL_SINGLE_HOST_MONGO_URI_REQUIRED');
 need(/^shms_s1_otp_test_\d+_[a-f0-9]{12}$/.test(dbName),'UNSAFE_TEST_DATABASE_NAME');
 await mongoose.connect(uri,{dbName,autoCreate:false,autoIndex:false,serverSelectionTimeoutMS:5000});
 db=mongoose.connection.db;
 need(db?.databaseName===dbName,'DATABASE_NAME_MISMATCH');
 const hello=await db.admin().command({hello:1}); need(!!hello.setName && hello.isWritablePrimary===true,'WRITABLE_REPLICA_SET_REQUIRED');
 const [reg,reqPhone,ver,repoA,repoO,repoV,hash,gen,pass,modelA,modelO]=await Promise.all([
  load('application/usecases/register-patient-account.use-case'),load('application/usecases/request-phone-verification.use-case'),load('application/usecases/verify-phone.use-case'),
  load('infrastructure/database/mongoose/repositories/mongo-user-account.repository'),load('infrastructure/database/mongoose/repositories/mongo-otp-challenge.repository'),load('infrastructure/database/mongoose/repositories/mongo-phone-verification.repository'),
  load('infrastructure/security/hmac-otp-protector'),load('infrastructure/security/crypto-otp-generator'),load('infrastructure/security/bcrypt-password-hasher'),
  load('infrastructure/database/mongoose/models/user-account.model'),load('infrastructure/database/mongoose/models/otp-challenges.model')]);
 need((await db.listCollections().toArray()).length===0,'TEST_DATABASE_NOT_EMPTY');
 // Only initialize models in the newly generated test database.
 await modelA.UserAccount.createCollection(); await modelO.OtpChallengeModel.createCollection();
 await modelA.UserAccount.createIndexes(); await modelO.OtpChallengeModel.createIndexes();
 accountRepo=new repoA.MongoUserAccountRepository(); otpRepo=new repoO.MongoOtpChallengeRepository(); verificationRepo=new repoV.MongoPhoneVerificationRepository();
 protector=new hash.HmacOtpProtector(randomBytes(32).toString('hex')); generator=new gen.CryptoOtpGenerator();
 register=new reg.RegisterPatientAccountUseCase(accountRepo,new pass.BcryptPasswordHasher());
 request=sender=>new reqPhone.RequestPhoneVerificationUseCase(accountRepo,otpRepo,generator,protector,sender);
 verify=new ver.VerifyPhoneUseCase(otpRepo,protector,verificationRepo); ready=true;
 console.log('Isolated MongoDB ready; Mock SMS only.');
 await check('OTP-015',async()=>{const f=await fixture(),o=await issue(f); await challenges().updateOne({_id:oid(o.id)},{$unset:{accountTokenVersion:''}}); await rejectAs(verifyCode(o.id,o.code)); need((await account(f)).status==='PENDING' && (await challenge(o.id)).usedAt==null,'LEGACY_CHALLENGE_CONSUMED');});
 await check('OTP-016',async()=>{const f=await fixture(),o=await issue(f); await challenges().updateOne({_id:oid(o.id)},{$currentDate:{invalidatedAt:true}}); await rejectAs(verifyCode(o.id,o.code)); need((await account(f)).status==='PENDING' && (await challenge(o.id)).usedAt==null,'INVALIDATED_CHALLENGE_CONSUMED');});
 await check('OTP-020',async()=>{const f=await fixture(),a=await issue(f),b=await failedIssue(f); const old=await challenge(a.id), bad=await challenge(b.id); need(old.deliveryStatus==='SENT' && old.invalidatedAt==null,'OLD_OTP_NOT_PRESERVED'); need(bad.deliveryStatus==='FAILED' && bad.invalidatedAt instanceof Date,'FAILED_STATE_NOT_PERSISTED'); await rejectAs(verifyCode(b.id,b.code)); need((await account(f)).status==='PENDING','FAILED_OTP_ACTIVATED_ACCOUNT'); const out=await verifyCode(a.id,a.code); need(out.status==='ACTIVE','OLD_OTP_NOT_USABLE');});
 await check('OTP-022',async()=>{const f=await fixture(),both=gate(); let arrived=0; const sender=async()=>{if(++arrived===2)both.resolve();await bounded(both.promise);}; const results=await Promise.allSettled([issue(f,sender),issue(f,sender)]); need(arrived===2,'BOTH_SENDERS_NOT_REACHED'); const successes=results.filter(x=>x.status==='fulfilled'); need(successes.length>=1,'NO_PUBLICATION_SUCCEEDED'); need(results.every(x=>x.status==='fulfilled'||x.reason?.name==='PhoneVerificationDeliveryError'),'UNEXPECTED_PUBLICATION_ERROR'); const live=await challenges().find(eligibleFilter(f)).toArray(); need(live.length===1,'LIVE_CHALLENGE_COUNT_NOT_ONE'); const winner=successes.find(x=>x.value.id===live[0]._id.toString()); need(winner,'LIVE_CHALLENGE_NOT_RETURNED'); need((await verifyCode(winner.value.id,winner.value.code)).status==='ACTIVE','WINNER_NOT_USABLE');});
 await check('OTP-023',async()=>{const f=await fixture(),entered=gate(),release=gate(); let input; const pending=issue(f,async p=>{input=p;entered.resolve();await bounded(release.promise);}); const settled=pending.then(value=>({value}),error=>({error})); try{await bounded(entered.promise); need((await challenge(input.challengeId)).deliveryStatus==='PENDING','NOT_PENDING_DURING_SEND'); await rejectAs(verifyCode(input.challengeId,input.code)); need((await account(f)).status==='PENDING','PENDING_OTP_ACTIVATED');}finally{release.resolve();await settled;} const result=await settled;need(!!result.value,'PUBLICATION_NOT_COMPLETED');});
 await check('OTP-024',async()=>{const f=await fixture(),o=await failedIssue(f),d=await challenge(o.id);need(d.deliveryStatus==='FAILED' && d.invalidatedAt instanceof Date,'FAILED_STATE_NOT_PERSISTED'); await rejectAs(verifyCode(o.id,o.code));need((await account(f)).status==='PENDING','FAILED_OTP_ACTIVATED');});
 await check('OTP-004',async()=>{const f=await fixture(),o=await issue(f); await challenges().updateOne({_id:oid(o.id)},{$set:{expiresAt:new Date(Date.now()-1000)}}); await rejectAs(verifyCode(o.id,o.code));need((await account(f)).status==='PENDING','EXPIRED_OTP_ACTIVATED');});
 await check('OTP-019',async()=>{const f=await fixture(),o=await issue(f),wrong=o.code==='000000'?'000001':'000000'; for(let i=1;i<=5;i++){await rejectAs(verifyCode(o.id,wrong));need((await challenge(o.id)).attempts===i,'ATTEMPT_COUNT_MISMATCH');}await rejectAs(verifyCode(o.id,o.code));const d=await challenge(o.id);need(d.attempts===5&&d.usedAt==null&&(await account(f)).status==='PENDING','ATTEMPT_LIMIT_NOT_ENFORCED');});
 async function oldVersion(){const f=await fixture(),o=await issue(f); const a=await register.execute({phone:f.phone,password:`New!${randomBytes(10).toString('hex')}`});need(a.accountId===f.id&&a.tokenVersion===f.version+1,'REGISTRATION_VERSION_NOT_INCREMENTED');f.version=a.tokenVersion;return {f,o};}
 await check('OTP-012',async()=>{const {o}=await oldVersion();await rejectAs(verifyCode(o.id,o.code));});
 await check('OTP-014',async()=>{const {f,o}=await oldVersion();await rejectAs(verifyCode(o.id,o.code));need((await account(f)).status==='PENDING'&&(await challenge(o.id)).usedAt==null,'ROLLBACK_STATE_INVALID');});
 await check('OTP-013',async()=>{const {f}=await oldVersion(),o=await issue(f);need((await challenge(o.id)).accountTokenVersion===f.version,'NEW_VERSION_BINDING_INVALID');const r=await verifyCode(o.id,o.code);need(r.accountId===f.id&&r.status==='ACTIVE'&&(await account(f)).status==='ACTIVE','NEW_VERSION_NOT_ACTIVE');});
 await check('OTP-021',async()=>{const f=await fixture(),o=await issue(f);const r=await Promise.allSettled([verifyCode(o.id,o.code),verifyCode(o.id,o.code)]);need(r.filter(x=>x.status==='fulfilled'&&x.value.status==='ACTIVE').length===1&&r.filter(x=>x.status==='rejected'&&x.reason?.name==='InvalidPhoneVerificationCodeError').length===1,'CONCURRENT_VERIFICATION_RESULT_INVALID');need((await account(f)).status==='ACTIVE'&&(await challenge(o.id)).usedAt instanceof Date,'CONCURRENT_VERIFY_STATE_INVALID');});
 await check('OTP-017',async()=>{const f=await fixture(),a=await issue(f);await issue(f);need((await challenge(a.id)).invalidatedAt instanceof Date,'OLD_CHALLENGE_NOT_INVALIDATED');await rejectAs(verifyCode(a.id,a.code));});
 await check('OTP-018',async()=>{const f=await fixture();await issue(f);const b=await issue(f);need((await verifyCode(b.id,b.code)).status==='ACTIVE','LATEST_OTP_NOT_ACTIVE');});
 await check('OTP-DB-004',async()=>{const f=await fixture(),o=await issue(f),d=await challenge(o.id);need(d.deliveryStatus==='SENT'&&d.invalidatedAt==null&&d.usedAt==null&&d.accountTokenVersion===f.version&&d.codeHash===protector.hash(o.code,o.id),'SENT_STATE_OR_BINDING_INVALID');});
 await check('OTP-025',async()=>{const f=await fixture();await issue(f);const before=await account(f);await issue(f);const after=await account(f);need(before.password===after.password&&before.tokenVersion===after.tokenVersion&&after.status==='PENDING','RESEND_CHANGED_CREDENTIALS');});
} catch(e){blocker=ownError(e);console.error('BLOCKED:',blocker);}
finally {
 for(const [id] of cases)if(!rows.some(r=>r.id===id))record(id,'SKIP',blocker||'NOT_EXECUTED');
 // Only drop the newly initialized database created by this run, never the configured S1 database.
 if(db && ready && db.databaseName===dbName && /^shms_s1_otp_test_\d+_[a-f0-9]{12}$/.test(dbName)){
  try{await db.dropDatabase();cleanup='Test database removed';}catch(e){cleanup='Test database retained: '+safeError(e);}
 }else if(db){cleanup='No cleanup attempted (setup incomplete)';}
 if(mongoose)try{await mongoose.disconnect();}catch{}
 const summary={total:rows.length,pass:rows.filter(r=>r.status==='PASS').length,fail:rows.filter(r=>r.status==='FAIL').length,skip:rows.filter(r=>r.status==='SKIP').length};
 mkdirSync(reportDir,{recursive:true});writeFileSync(join(reportDir,'report.json'),JSON.stringify({runId,testDatabase:dbName,scope:'UseCase + MongoDB integration; mock SMS; no HTTP',blocker,cleanup,summary,results:rows},null,2));
 const csv=v=>'"'+String(v??'').replaceAll('"','""')+'"';writeFileSync(join(reportDir,'report.csv'),'id,name,status,detail\n'+rows.map(r=>[r.id,r.name,r.status,r.detail].map(csv).join(',')).join('\n')+'\n');
 console.log('Summary:',JSON.stringify(summary));console.log('Cleanup:',cleanup);console.log('Report:',reportDir);process.exitCode=summary.fail||summary.skip?1:0;
}
