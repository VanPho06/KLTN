import {randomBytes, randomUUID, generateKeyPairSync} from 'node:crypto';
import {createRequire} from 'node:module';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {dirname,resolve,join} from 'node:path';
import {readFileSync,mkdirSync,writeFileSync} from 'node:fs';

const here=dirname(fileURLToPath(import.meta.url));
const service=resolve(here,'../../../services/identity-patient-service');
const runId=`${Date.now()}_${randomBytes(6).toString('hex')}`;
const dbName=`shms_s1_staff_test_${runId}`;
const reportDir=join(here,'reports',runId);
const tests=[];const rows=[];
let mongoose,db,server,owned=false,blocker='',cleanup='Not connected';
let A,S,R,G,O,authz,scope,create,read,roles,issuer,authenticate,activation,express,verifyCredentials,hasher,base,admin,limited,foreign,nurse,doctor,patient,dept,fac,fac2,foreignRole,globalRole,localRole,inactiveRole,keys,sendLog,failPhones,activationRequest,activationVerify,activationCrypto,activationRepo,activationRequestRepo;
const origin='http://127.0.0.1:5173';
const originalLog=console.log.bind(console),originalError=console.error.bind(console),originalWarn=console.warn.bind(console);
const need=(ok,label)=>{if(!ok)throw new Error(label);};
const errCode=e=>typeof e?.code==='string'&&/^[A-Z0-9_]{1,100}$/.test(e.code)?e.code:typeof e?.name==='string'&&/^[A-Za-z0-9_]{1,100}$/.test(e.name)?e.name:'UnknownError';
const safe=e=>e?.constructor===Error&&/^[A-Z0-9_ :.-]{1,180}$/.test(e.message)?e.message:errCode(e);
const diagnostic=e=>{
 const name=errCode(e).toUpperCase();
 const numeric=Number.isSafeInteger(e?.code)?`_CODE_${e.code}`:'';
 const allowed=['facilityId','staffCode','phone','email','userAccountId','_id'];
 const fields=Object.keys(e?.keyPattern??{}).filter(k=>allowed.includes(k)).map(k=>k.toUpperCase()).sort().join('_');
 const field=allowed.includes(e?.field)?`_FIELD_${e.field.toUpperCase()}`:'';
 return `${name}${numeric}${fields?'_KEY_'+fields:''}${field}`;
};
const test=(id,name,fn)=>tests.push({id,name,fn});
const oid=x=>x===undefined?new mongoose.Types.ObjectId():new mongoose.Types.ObjectId(x);
const hex=x=>String(x);
const account=id=>db.collection('user_accounts').findOne({_id:oid(id)});
const staff=id=>db.collection('staff').findOne({_id:oid(id)});
const otp=id=>db.collection('otp_challenges').findOne({_id:oid(id)});
const audits=(action,id)=>db.collection('audit_events').countDocuments({action,targetId:id});
let counter=0;let fixtureHash;
const phone=()=>`000${String(++counter).padStart(7,'0')}`;
const password=()=>`Test!${randomBytes(12).toString('hex')}`;
const newInput=(over={})=>{const p=phone();return {staffCode:`IT-${counter}`,fullName:'Nguyễn Test '+counter,jobType:'NURSE',phone:p,email:`test${counter}@example.invalid`,password:password(),...over};};
const actor=f=>({accountId:f.accountId});
const facilityScope=(f=fac)=>({type:'FACILITY',facilityId:hex(f)});
const permission=(f,p='iam.staff.read',sc=facilityScope())=>authz.execute({accountId:f.accountId,permission:p,scope:sc});
async function reject(p,code,field){try{await p;}catch(e){need(errCode(e)===code,`EXPECTED_${code}_GOT_${errCode(e)}`);if(field)need(e.field===field,'ERROR_FIELD_MISMATCH');return;}throw new Error('EXPECTED_REJECTION_BUT_SUCCEEDED');}
async function seedStaff({facility=fac,jobType='ADMIN',status='ACTIVE',staffStatus='ACTIVE',name,code}={}){const a=oid(),s=oid(),p=phone();await A.create({_id:a,phone:p,password:fixtureHash,accountType:'STAFF',staffId:s,status,verifiedAt:status==='ACTIVE'?new Date():null,tokenVersion:0,failedLoginCount:0,lockedUntil:null});await S.create({_id:s,facilityId:facility,staffCode:code||`SEED-${counter}`,fullName:name||`Fixture ${counter}`,jobType,userAccountId:a,status:staffStatus,contact:{phone:p}});return {accountId:hex(a),staffId:hex(s),phone:p,facilityId:hex(facility)};}
async function seedRole(facility,codes,status='ACTIVE'){return R.create({facilityId:facility,roleCode:`ROLE-${randomBytes(4).toString('hex')}`,name:'Integration fixture',status,systemRole:facility===null,permissionsCode:codes});}
async function grant(f,r,over={}){return G.create({facilityId:oid(f.facilityId),accountId:oid(f.accountId),roleId:r._id,scope:{type:'FACILITY',departmentId:null},effectiveFrom:new Date(Date.now()-60000),assignedBy:oid(admin?.staffId||f.staffId),status:'ACTIVE',...over});}
async function token(f,type='STAFF',v=0){return (await issuer.issue({accountId:f.accountId,accountType:type,tokenVersion:v})).accessToken;}
async function http(path,{method='GET',token:t,key,body,headers={}}={}){const h={...headers};if(t)h.authorization=`Bearer ${t}`;if(key!==undefined)h['x-shms-service-key']=key;if(body!==undefined)h['content-type']='application/json';const res=await fetch(base+path,{method,headers:h,body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(20000)});let data;try{data=await res.json();}catch{data=null;}return {status:res.status,body:data,headers:res.headers};}
function status(r,n,code){need(r.status===n,`EXPECTED_HTTP_${n}_GOT_${r.status}_${r.body?.error?.code||'NO_CODE'}`);if(code)need(r.body?.error?.code===code,`EXPECTED_${code}_GOT_${r.body?.error?.code||'NO_CODE'}`);}
const post=(path,body,t,key)=>http(path,{method:'POST',body,token:t,key});
const internal=(path,p,t=admin.token,key=keys.s2)=>post(path,{permission:p},t,key);
const authPath='/auth/staff-activation';
async function requestOTP(f){const r=await post(authPath+'/request',{phone:f.phone});status(r,202);const id=r.body?.data?.challengeId;need(typeof id==='string'&&/^[a-f0-9]{24}$/.test(id),'INVALID_CHALLENGE_RECEIPT');const sent=sendLog.get(id);need(sent?.phone===f.phone,'MOCK_SMS_NOT_CAPTURED');return {id,code:sent.code};}
const verifyOTP=(o,p=password())=>post(authPath+'/verify',{challengeId:o.id,code:o.code,newPassword:p});
const credentials=(f,p)=>verifyCredentials.execute({identifier:{type:'PHONE',value:f.phone},password:p});
const ctx=()=>({ip:'127.0.0.1',requestId:randomUUID()});
async function issueDirect(f){const r=await activationRequest.execute({phone:f.phone},ctx());const sent=sendLog.get(r.challengeId);need(sent?.phone===f.phone,'MOCK_SMS_NOT_CAPTURED');return {id:r.challengeId,code:sent.code};}
const activateDirect=(o,p=password())=>activationVerify.execute({challengeId:o.id,code:o.code,newPassword:p},ctx());
const wrong=o=>o.code==='000000'?'000001':'000000';
const cleanSecrets=value=>!/("(?:password|passwordHash|codeHash|refreshToken|accessToken)"\s*:)/i.test(JSON.stringify(value));

// T6 — role catalogue and authorization. Seed role assignment docs; no public role mutation API assumed.
test('RBAC-001','Role catalogue: local and shared roles only',async()=>{const r=await http('/auth/roles',{token:admin.token});status(r,200);const d=r.body?.data;need(d?.facilityId===hex(fac)&&Array.isArray(d.roles),'ROLE_RESPONSE_INVALID');const ids=d.roles.map(x=>x.roleId);need(ids.includes(hex(localRole._id))&&ids.includes(hex(globalRole._id))&&ids.includes(hex(inactiveRole._id))&&!ids.includes(hex(foreignRole._id)),'ROLE_FACILITY_FILTER_INVALID');});
test('RBAC-002','Role catalogue returns exact permission codes',async()=>{const r=await roles.execute(hex(fac));const item=r.find(x=>x.roleId===hex(localRole._id));need(Array.isArray(item?.permissionCodes)&&JSON.stringify([...item.permissionCodes].sort())===JSON.stringify([...localRole.permissionsCode].sort()),'ROLE_PERMISSION_PROJECTION_INVALID');});
test('RBAC-003','Role catalogue requires JWT',async()=>status(await http('/auth/roles'),401,'AUTHENTICATION_REQUIRED'));
test('RBAC-004','Role catalogue denies staff without permission',async()=>status(await http('/auth/roles',{token:limited.token}),403,'FORBIDDEN'));
test('RBAC-005','Facility grant allows matching permission',async()=>{await permission(admin,'iam.staff.create');});
test('RBAC-006','Missing permission denied',async()=>reject(permission(limited,'iam.staff.create'),'FORBIDDEN'));
test('RBAC-007','Cross-facility permission denied',async()=>reject(permission(admin,'iam.staff.read',facilityScope(fac2)),'FORBIDDEN'));
test('RBAC-008','Department grant cannot authorize entire facility',async()=>{const f=await seedStaff();const r=await seedRole(fac,['iam.staff.read']);await grant(f,r,{scope:{type:'DEPARTMENT',departmentId:dept}});await reject(permission(f),'FORBIDDEN');});
test('RBAC-009','Department grant matches only its department',async()=>{const f=await seedStaff();const r=await seedRole(fac,['iam.staff.read']);await grant(f,r,{scope:{type:'DEPARTMENT',departmentId:dept}});await permission(f,'iam.staff.read',{type:'DEPARTMENT',facilityId:hex(fac),departmentId:hex(dept)});await reject(permission(f,'iam.staff.read',{type:'DEPARTMENT',facilityId:hex(fac),departmentId:hex(oid())}),'FORBIDDEN');});
test('RBAC-010','Inactive role denied',async()=>{const f=await seedStaff();const r=await seedRole(fac,['iam.staff.read'],'INACTIVE');await grant(f,r);await reject(permission(f),'FORBIDDEN');});
test('RBAC-011','Expired assignment denied',async()=>{const f=await seedStaff();const r=await seedRole(fac,['iam.staff.read']);await grant(f,r,{effectiveFrom:new Date(Date.now()-120000),effectiveTo:new Date(Date.now()-60000)});await reject(permission(f),'FORBIDDEN');});
test('RBAC-012','Future assignment denied',async()=>{const f=await seedStaff();const r=await seedRole(fac,['iam.staff.read']);await grant(f,r,{effectiveFrom:new Date(Date.now()+600000)});await reject(permission(f),'FORBIDDEN');});
test('RBAC-013','Revoked assignment denied',async()=>{const f=await seedStaff();const r=await seedRole(fac,['iam.staff.read']);await grant(f,r,{status:'REVOKED',revokedAt:new Date(),revokedBy:oid(admin.staffId)});await reject(permission(f),'FORBIDDEN');});
test('RBAC-014','Disabled account and inactive staff denied',async()=>{for(const opt of [{status:'DISABLED'},{staffStatus:'INACTIVE'}]){const f=await seedStaff(opt);await grant(f,localRole);await reject(permission(f),'FORBIDDEN');}});
test('RBAC-015','Wrong-facility role and unknown permission denied',async()=>{const f=await seedStaff();await grant(f,foreignRole);await reject(permission(f),'FORBIDDEN');await reject(permission(admin,'unknown.test.permission'),'FORBIDDEN');});

// T7 — creation via actual use case and public route, conflicts and atomic persistence.
test('STF-001','Create staff through HTTP and persist account staff audit',async()=>{const i=newInput();const r=await post('/auth/staff',i,admin.token);status(r,201);const d=r.body?.data;need(d?.accountType==='STAFF'&&d.accountStatus==='PENDING'&&d.staffStatus==='ACTIVE'&&d.facilityId===hex(fac)&&cleanSecrets(r.body),'CREATE_RESPONSE_INVALID');const a=await account(d.accountId),s=await staff(d.staffId);need(a?.status==='PENDING'&&a.tokenVersion===0&&hex(a.staffId)===d.staffId&&hex(s?.userAccountId)===d.accountId&&hex(s?.facilityId)===hex(fac)&&/^\$2[aby]\$/.test(a.password)&&a.password!==i.password,'STAFF_LINK_OR_HASH_INVALID');need(await audits('IAM_STAFF_ACCOUNT_CREATED',d.accountId)===1,'CREATE_AUDIT_MISSING');});
test('STF-002','Create route rejects missing authentication',async()=>status(await post('/auth/staff',newInput()),401,'AUTHENTICATION_REQUIRED'));
test('STF-003','Create route rejects insufficient permission',async()=>status(await post('/auth/staff',newInput(),limited.token),403,'FORBIDDEN'));
test('STF-004','Create rejects client supplied facility or roles',async()=>{const i=newInput({facilityId:hex(fac2),roleIds:[]});await reject(create.execute(actor(admin),i),'INVALID_STAFF_ACCOUNT_INPUT','body');});
test('STF-005','Create rejects invalid job type',async()=>reject(create.execute(actor(admin),newInput({jobType:'INVALID'})),'INVALID_STAFF_ACCOUNT_INPUT','jobType'));
test('STF-006','Create rejects invalid phone',async()=>reject(create.execute(actor(admin),newInput({phone:'123'})),'INVALID_STAFF_ACCOUNT_INPUT','phone'));
test('STF-007','Create rejects short and oversized password',async()=>{for(const p of ['short','á'.repeat(37)])await reject(create.execute(actor(admin),newInput({password:p})),'INVALID_STAFF_ACCOUNT_INPUT','password');});
test('STF-008','Create rejects invalid email and staff code',async()=>{await reject(create.execute(actor(admin),newInput({email:'invalid'})),'INVALID_STAFF_ACCOUNT_INPUT','email');await reject(create.execute(actor(admin),newInput({staffCode:'!BAD'})),'INVALID_STAFF_ACCOUNT_INPUT','staffCode');});
test('STF-009','Duplicate phone rejected without extra staff or account',async()=>{const i=newInput();await create.execute(actor(admin),i);const a=await db.collection('user_accounts').countDocuments(),s=await db.collection('staff').countDocuments();await reject(create.execute(actor(admin),newInput({phone:i.phone})),'STAFF_ACCOUNT_CONFLICT','phone');need(await db.collection('user_accounts').countDocuments()===a&&await db.collection('staff').countDocuments()===s,'DUPLICATE_PHONE_LEFT_PARTIAL_DATA');});
test('STF-010','Duplicate email rejected',async()=>{const i=newInput();await create.execute(actor(admin),i);await reject(create.execute(actor(admin),newInput({email:i.email})),'STAFF_ACCOUNT_CONFLICT','email');});
test('STF-011','Duplicate staff code rolls back account insert and audit',async()=>{
 const i=newInput();
 try{await create.execute(actor(admin),i);}catch(e){throw new Error('STF011_SETUP_'+diagnostic(e));}
 const j=newInput({staffCode:i.staffCode});
 const ac=db.collection('user_accounts'),st=db.collection('staff'),au=db.collection('audit_events');
 const filter={facilityId:fac,staffCode:i.staffCode};
 const before=await Promise.all([ac.countDocuments(),st.countDocuments(),au.countDocuments({action:'IAM_STAFF_ACCOUNT_CREATED'}),st.countDocuments(filter)]);
 need(before[3]===1&&!await ac.findOne({phone:j.phone})&&!await ac.findOne({email:j.email}),'STF011_FIXTURE_INVALID');
 let failure;try{await create.execute(actor(admin),j);}catch(e){failure=e;}
 const after=await Promise.all([ac.countDocuments(),st.countDocuments(),au.countDocuments({action:'IAM_STAFF_ACCOUNT_CREATED'}),st.countDocuments(filter)]);
 const rollback=before.every((v,k)=>v===after[k])&&!await ac.findOne({phone:j.phone})&&!await ac.findOne({email:j.email});
 const result=rollback?'ROLLBACK_OK':'ROLLBACK_FAILED';
 need(failure,`STF011_DUPLICATE_SUCCEEDED_${result}`);
 need(errCode(failure)==='STAFF_ACCOUNT_CONFLICT'&&failure.field==='staffCode',`STF011_${diagnostic(failure)}_${result}`);
 need(rollback,'STF011_DUPLICATE_STAFF_CODE_ROLLBACK_FAILED');
});
test('STF-012','Same staff code in different facilities allowed',async()=>{const i=newInput();const x=await create.execute(actor(admin),i);const y=await create.execute(actor(foreign),newInput({staffCode:i.staffCode}));need(x.facilityId!==y.facilityId&&x.staffCode===y.staffCode,'FACILITY_STAFF_CODE_SCOPE_INVALID');});
test('STF-013','Concurrent duplicate creation succeeds only once',async()=>{const i=newInput();const j=newInput({phone:i.phone});const r=await Promise.allSettled([create.execute(actor(admin),i),create.execute(actor(admin),j)]);need(r.filter(x=>x.status==='fulfilled').length===1&&r.filter(x=>x.status==='rejected'&&errCode(x.reason)==='STAFF_ACCOUNT_CONFLICT').length===1,'CONCURRENT_CREATION_RESULT_INVALID');need(await db.collection('user_accounts').countDocuments({phone:i.phone})===1,'DUPLICATE_ACCOUNT_PERSISTED');const a=await db.collection('user_accounts').findOne({phone:i.phone});need(await db.collection('staff').countDocuments({userAccountId:a._id})===1,'DUPLICATE_STAFF_PERSISTED');});
test('STF-014','Staff creation does not grant roles implicitly',async()=>{const x=await create.execute(actor(admin),newInput());need(await db.collection('role_assignments').countDocuments({accountId:oid(x.accountId)})===0,'UNEXPECTED_ROLE_ASSIGNMENT');});

// T8 — read routes, filtering and scope.
test('READ-001','Staff list uses actor facility and excludes other facility',async()=>{const r=await http('/auth/staff?pageSize=50',{token:admin.token});status(r,200);need(Array.isArray(r.body?.data)&&r.body.data.length>0&&r.body.data.every(x=>x.facilityId===hex(fac))&&!r.body.data.some(x=>x.staffId===foreign.staffId)&&cleanSecrets(r.body),'STAFF_LIST_SCOPE_OR_FIELDS_INVALID');});
test('READ-002','Staff pagination count and non-overlapping pages',async()=>{const a=await http('/auth/staff?page=1&pageSize=2',{token:admin.token}),b=await http('/auth/staff?page=2&pageSize=2',{token:admin.token});status(a,200);status(b,200);need(a.body.data.length===2&&b.body.data.length===2&&a.body.pagination.total===b.body.pagination.total&&a.body.pagination.hasNext&&b.body.pagination.hasPrevious&&!b.body.data.some(x=>a.body.data.some(y=>x.staffId===y.staffId)),'PAGINATION_INVALID');});
test('READ-003','Search Vietnamese name without accents',async()=>{const f=await seedStaff({name:'Đặng Minh Kiểm Thử'});const r=await http('/auth/staff?q='+encodeURIComponent('dang minh kiem thu'),{token:admin.token});status(r,200);need(r.body.data.some(x=>x.staffId===f.staffId),'NORMALIZED_NAME_SEARCH_FAILED');});
test('READ-004','Literal search escapes regular expression syntax',async()=>{const r=await http('/auth/staff?q='+encodeURIComponent('.*'),{token:admin.token});status(r,200);need(r.body.data.length===0,'REGEX_SEARCH_NOT_LITERAL');});
test('READ-005','Filter job type',async()=>{const r=await http('/auth/staff?jobType=DOCTOR&pageSize=50',{token:admin.token});status(r,200);need(r.body.data.length>0&&r.body.data.every(x=>x.jobType==='DOCTOR'),'JOB_FILTER_INVALID');});
test('READ-006','Filter account PENDING and staff ACTIVE',async()=>{await seedStaff({status:'PENDING'});const r=await http('/auth/staff?accountStatus=PENDING&staffStatus=ACTIVE&pageSize=50',{token:admin.token});status(r,200);need(r.body.data.length>0&&r.body.data.every(x=>x.account.status==='PENDING'&&x.staffStatus==='ACTIVE'),'STATUS_FILTER_INVALID');});
test('READ-007','Staff detail response has no credentials',async()=>{const r=await http('/auth/staff/'+doctor.staffId,{token:admin.token});status(r,200);need(r.body.staffId===doctor.staffId&&r.body.account.accountId===doctor.accountId&&cleanSecrets(r.body),'STAFF_DETAIL_INVALID');});
test('READ-008','Cross-facility staff detail hidden',async()=>status(await http('/auth/staff/'+foreign.staffId,{token:admin.token}),404,'STAFF_ACCOUNT_NOT_FOUND'));
test('READ-009','Missing staff detail returns not found',async()=>status(await http('/auth/staff/'+hex(oid()),{token:admin.token}),404,'STAFF_ACCOUNT_NOT_FOUND'));
test('READ-010','Invalid query and invalid staffId rejected',async()=>{status(await http('/auth/staff?page=0',{token:admin.token}),400,'INVALID_STAFF_QUERY');status(await http('/auth/staff?facilityId='+hex(fac2),{token:admin.token}),400,'INVALID_STAFF_QUERY');status(await http('/auth/staff/bad-id',{token:admin.token}),400,'INVALID_STAFF_ID');});
test('READ-011','Staff list and detail require appropriate permission',async()=>{status(await http('/auth/staff',{token:limited.token}),403,'FORBIDDEN');status(await http('/auth/staff/'+doctor.staffId,{token:patient.token}),403,'FORBIDDEN');});
test('READ-012','Broken account-staff linkage hidden from read model',async()=>{const f=await seedStaff();await A.updateOne({_id:oid(f.accountId)},{$unset:{staffId:1}});status(await http('/auth/staff/'+f.staffId,{token:admin.token}),404,'STAFF_ACCOUNT_NOT_FOUND');});

// T9 — actual activation use cases + actual HTTP adapter, actual limits for HTTP.
test('ACT-001','Pending staff cannot log in before activation',async()=>{const i=newInput();await create.execute(actor(admin),i);await reject(credentials(i,i.password),'InvalidCredentialsError');});
test('ACT-002','Activation request persists SENT challenge and binding',async()=>{const f=await seedStaff({status:'PENDING'}),o=await requestOTP(f),d=await otp(o.id);need(d?.purpose==='ACTIVATE_STAFF'&&d.deliveryStatus==='SENT'&&hex(d.accountId)===f.accountId&&hex(d.staffId)===f.staffId&&hex(d.facilityId)===f.facilityId&&d.accountTokenVersion===0&&d.attempts===0&&d.usedAt===null&&d.invalidatedAt===null&&d.expiresAt>Date.now()&&await audits('IAM_STAFF_ACTIVATION_REQUESTED',f.accountId)===1,'ACTIVATION_CHALLENGE_INVALID');});
test('ACT-003','Unknown phone yields generic receipt without sending SMS',async()=>{const p=phone(),n=sendLog.size;const r=await post(authPath+'/request',{phone:p});status(r,202);need(sendLog.size===n&&!await otp(r.body.data.challengeId),'UNKNOWN_PHONE_SENT_OR_PERSISTED');});
test('ACT-004','Active staff and patient activation requests do not send OTP',async()=>{for(const f of [admin,patient]){const n=sendLog.size;const r=await post(authPath+'/request',{phone:f.phone});status(r,202);need(sendLog.size===n&&!await otp(r.body.data.challengeId),'INELIGIBLE_ACTIVATION_SENT');}});
test('ACT-005','Wrong code increments attempts and leaves account pending',async()=>{const f=await seedStaff({status:'PENDING'}),o=await requestOTP(f);status(await verifyOTP({...o,code:wrong(o)}),400,'STAFF_ACTIVATION_WRONG_CODE');need((await otp(o.id)).attempts===1&&(await account(f.accountId)).status==='PENDING','WRONG_CODE_STATE_INVALID');});
test('ACT-006','Correct code sets new password activates and audits',async()=>{const i=newInput(),f=await create.execute(actor(admin),i),o=await requestOTP({...f,phone:i.phone}),p=password();const r=await verifyOTP(o,p);status(r,200);const a=await account(f.accountId);need(r.body?.data?.accountId===f.accountId&&a.status==='ACTIVE'&&a.tokenVersion===1&&a.verifiedAt instanceof Date&&(await otp(o.id)).usedAt instanceof Date&&await audits('IAM_STAFF_ACCOUNT_ACTIVATED',f.accountId)===1,'ACTIVATION_STATE_INVALID');await reject(credentials(i,i.password),'InvalidCredentialsError');const login=await credentials(i,p);need(login.accountId===f.accountId&&login.accountType==='STAFF','NEW_PASSWORD_LOGIN_FAILED');});
test('ACT-007','Used activation OTP cannot be replayed',async()=>{const f=await seedStaff({status:'PENDING'}),o=await issueDirect(f);await activateDirect(o);await reject(activateDirect(o),'STAFF_ACTIVATION_INVALID_OR_EXPIRED');});
test('ACT-008','Expired activation OTP rejected',async()=>{
 const f=await seedStaff({status:'PENDING'}),o=await issueDirect(f);
 const coll=db.collection('otp_challenges'),id=oid(o.id);
 // Match the database clock used by production $expr / $$NOW, not the host clock.
 const upd=await coll.updateOne({_id:id},[{$set:{expiresAt:{$subtract:['$$NOW',60000]}}}]);
 need(upd.matchedCount===1&&upd.modifiedCount===1,'ACT008_EXPIRY_FIXTURE_WRITE_FAILED');
 const [fixture]=await coll.aggregate([{$match:{_id:id}},{$project:{expired:{$lte:['$expiresAt','$$NOW']},unused:{$eq:['$usedAt',null]}}}]).toArray();
 need(!fixture||(fixture.expired===true&&fixture.unused===true),'ACT008_EXPIRY_FIXTURE_NOT_EXPIRED');
 // TTL may remove the record. If it remains, inspect the same server-side expiry predicate.
 const nativeLive=!!await coll.findOne({_id:id,$expr:{$gt:['$expiresAt','$$NOW']}});
 const repoLive=!!await activationRepo.findUsableChallenge(o.id);
 let failure;try{await activateDirect(o);}catch(e){failure=e;}
 const a=await account(f.accountId),d=await otp(o.id);
 const state=a?.status==='PENDING'&&(!d||d.usedAt===null)?'STATE_OK':'STATE_CHANGED';
 const flags=`FIXTURE_${fixture?'EXPIRED':'TTL_REMOVED'}_NATIVE_${nativeLive?'LIVE':'DEAD'}_REPO_${repoLive?'LIVE':'DEAD'}_${state}`;
 need(failure,`ACT008_ACCEPTED_${flags}`);
 need(errCode(failure)==='STAFF_ACTIVATION_INVALID_OR_EXPIRED',`ACT008_${diagnostic(failure)}_${flags}`);
 need(state==='STATE_OK','ACT008_REJECTED_BUT_STATE_CHANGED');
 need(!repoLive&&!nativeLive,`ACT008_EXPIRY_READ_INCONSISTENT_${flags}`);
});
test('ACT-009','Five wrong attempts lock the challenge',async()=>{const f=await seedStaff({status:'PENDING'}),o=await issueDirect(f);for(let i=1;i<=5;i++)await reject(activateDirect({...o,code:wrong(o)}),i===5?'STAFF_ACTIVATION_ATTEMPTS_EXHAUSTED':'STAFF_ACTIVATION_WRONG_CODE');await reject(activateDirect(o),'STAFF_ACTIVATION_INVALID_OR_EXPIRED');need((await otp(o.id)).attempts===5&&(await account(f.accountId)).status==='PENDING','ATTEMPT_LIMIT_INVALID');});
test('ACT-010','New staff activation OTP invalidates old one (no cooldown in isolated use case)',async()=>{const f=await seedStaff({status:'PENDING'}),a=await issueDirect(f),b=await issueDirect(f);need((await otp(a.id)).invalidatedAt instanceof Date,'OLD_STAFF_OTP_NOT_INVALIDATED');await reject(activateDirect(a),'STAFF_ACTIVATION_INVALID_OR_EXPIRED');need((await activateDirect(b)).status==='ACTIVE','LATEST_STAFF_OTP_FAILED');});
test('ACT-011','Failed SMS marks staff activation challenge unusable',async()=>{const f=await seedStaff({status:'PENDING'});failPhones.add(f.phone);try{await reject(activationRequest.execute({phone:f.phone},ctx()),'STAFF_ACTIVATION_DELIVERY_UNAVAILABLE');const d=await db.collection('otp_challenges').findOne({accountId:oid(f.accountId),purpose:'ACTIVATE_STAFF'});need(d?.deliveryStatus==='FAILED'&&d.invalidatedAt instanceof Date,'FAILED_ACTIVATION_STATE_INVALID');const sent=sendLog.get(hex(d._id));await reject(activateDirect({id:hex(d._id),code:sent.code}),'STAFF_ACTIVATION_INVALID_OR_EXPIRED');}finally{failPhones.delete(f.phone);}});
test('ACT-012','Concurrent activation consumes challenge once',async()=>{const f=await seedStaff({status:'PENDING'}),o=await issueDirect(f);const r=await Promise.allSettled([activateDirect(o),activateDirect(o)]);need(r.filter(x=>x.status==='fulfilled'&&x.value.status==='ACTIVE').length===1&&r.filter(x=>x.status==='rejected'&&errCode(x.reason)==='STAFF_ACTIVATION_INVALID_OR_EXPIRED').length===1&&(await account(f.accountId)).status==='ACTIVE'&&(await otp(o.id)).usedAt instanceof Date,'CONCURRENT_ACTIVATION_INVALID');});
test('ACT-013','Disabled staff cannot complete activation',async()=>{const f=await seedStaff({status:'PENDING'}),o=await issueDirect(f);await S.updateOne({_id:oid(f.staffId)},{$set:{status:'INACTIVE'}});await reject(activateDirect(o),'STAFF_ACTIVATION_INVALID_OR_EXPIRED');need((await account(f.accountId)).status==='PENDING'&&(await otp(o.id)).usedAt===null,'INACTIVE_STAFF_ACTIVATED');});
test('ACT-014','Immediate staff OTP resend is rate limited',async()=>{const f=await seedStaff({status:'PENDING'});await requestOTP(f);const r=await post(authPath+'/request',{phone:f.phone});status(r,429,'STAFF_ACTIVATION_RATE_LIMITED');need(Number(r.headers.get('retry-after'))>0,'RETRY_AFTER_MISSING');});
test('ACT-015','Activation OTP rejects wrong account version',async()=>{const f=await seedStaff({status:'PENDING'}),o=await issueDirect(f);await A.updateOne({_id:oid(f.accountId)},{$inc:{tokenVersion:1}});await reject(activateDirect(o),'STAFF_ACTIVATION_INVALID_OR_EXPIRED');need((await account(f.accountId)).status==='PENDING'&&(await otp(o.id)).usedAt===null,'STALE_ACTIVATION_CONSUMED');});

// T10 — representative actual internal routers, ephemeral RSA JWT and service keys.
const s2='/internal/s2/catalog/authorize',s3='/internal/s3/clinical/authorize',s4='/internal/s4/catalog/authorize',s6='/internal/s6/billing/authorize',sv='/internal/s4/staff/verify';
test('INT-001','S2 authorization with valid JWT and service key',async()=>{const r=await internal(s2,'cfg.facility.read');status(r,200);const d=r.body?.data;need(d?.allowed===true&&d.contractVersion===1&&d.accountId===admin.accountId&&d.staffId===admin.staffId&&d.facilityId===hex(fac)&&d.permission==='cfg.facility.read','INTERNAL_RESPONSE_INVALID');});
test('INT-002','S2 rejects absent service key',async()=>status(await post(s2,{permission:'cfg.facility.read'},admin.token),401,'INTERNAL_CALLER_UNAUTHORIZED'));
test('INT-003','S2 rejects incorrect service key',async()=>status(await internal(s2,'cfg.facility.read',admin.token,keys.s4),401,'INTERNAL_CALLER_UNAUTHORIZED'));
test('INT-004','S2 rejects missing JWT',async()=>status(await post(s2,{permission:'cfg.facility.read'},undefined,keys.s2),401,'AUTHENTICATION_REQUIRED'));
test('INT-005','S2 rejects tampered JWT',async()=>{const [a,b,c]=admin.token.split('.');status(await internal(s2,'cfg.facility.read',`${a}.${b}.${c[0]==='A'?'B':'A'}${c.slice(1)}`),401,'INVALID_ACCESS_TOKEN');});
test('INT-006','S2 rejects valid JWT without permission',async()=>status(await internal(s2,'cfg.facility.read',limited.token),403,'FORBIDDEN'));
test('INT-007','S2 rejects patient JWT',async()=>status(await internal(s2,'cfg.facility.read',patient.token),403,'FORBIDDEN'));
test('INT-008','S2 rejects client supplied facility and unknown permission',async()=>{status(await post(s2,{permission:'cfg.facility.read',facilityId:hex(fac2)},admin.token,keys.s2),400,'INVALID_AUTHORIZATION_REQUEST');status(await internal(s2,'not.a.permission'),400,'INVALID_AUTHORIZATION_REQUEST');});
test('INT-009','S2 rejects JWT from obsolete account tokenVersion',async()=>{const f=await seedStaff();await grant(f,localRole);const t=await token(f);await A.updateOne({_id:oid(f.accountId)},{$inc:{tokenVersion:1}});status(await internal(s2,'cfg.facility.read',t),401,'INVALID_ACCESS_TOKEN');});
test('INT-010','S4 catalogue allows diagnostic permission only',async()=>{status(await internal(s4,'dia.catalog.read',admin.token,keys.s4),200);status(await internal(s4,'cfg.facility.read',admin.token,keys.s4),400,'INVALID_AUTHORIZATION_REQUEST');});
test('INT-011','S4 verifies eligible doctor and rejects wrong job type',async()=>{const r=await post(sv,{staffId:doctor.staffId,role:'DOCTOR'},admin.token,keys.s4);status(r,200);need(r.body?.data?.staffId===doctor.staffId&&r.body.data.jobType==='DOCTOR','S4_STAFF_REFERENCE_INVALID');status(await post(sv,{staffId:nurse.staffId,role:'DOCTOR'},admin.token,keys.s4),403,'FORBIDDEN');});
test('INT-012','S4 denies staff from another facility and invalid role',async()=>{status(await post(sv,{staffId:foreign.staffId,role:'DOCTOR'},admin.token,keys.s4),403,'FORBIDDEN');status(await post(sv,{staffId:doctor.staffId,role:'ADMIN'},admin.token,keys.s4),400,'INVALID_INPUT');});
test('INT-013','S6 permits billing permission and rejects nonbilling permission',async()=>{status(await internal(s6,'bil.invoice.read',admin.token,keys.s6),200);status(await internal(s6,'cfg.facility.read',admin.token,keys.s6),400,'INVALID_AUTHORIZATION_REQUEST');});
test('INT-014','S6 rejects foreign service key and missing grant',async()=>{status(await internal(s6,'bil.invoice.read',admin.token,keys.s2),401,'INTERNAL_CALLER_UNAUTHORIZED');status(await internal(s6,'bil.invoice.read',limited.token,keys.s6),403,'FORBIDDEN');});
test('INT-015','S3 rejects wrong service key and missing JWT',async()=>{status(await internal(s3,'cln.record.read',doctor.token,keys.s2),401,'INTERNAL_CALLER_UNAUTHORIZED');status(await post(s3,{permission:'cln.record.read'},undefined,keys.s3),401,'AUTHENTICATION_REQUIRED');});
test('INT-016','S3 rejects staff without clinical permission',async()=>status(await internal(s3,'cln.record.read',limited.token,keys.s3),403,'FORBIDDEN'));

async function load(path){return import(pathToFileURL(join(service,'dist','src',path+'.js')).href);}
async function cls(path,name){const m=await load(path);need(typeof m[name]==='function','MODULE_EXPORT_MISSING');return m[name];}
const repos='infrastructure/database/mongoose/repositories/';const models='infrastructure/database/mongoose/models/';const sec='infrastructure/security/';const uc='application/usecases/';const routes='presentation/http/routes/';const mw='presentation/http/middlewares/';
async function setup(){
 const req=createRequire(join(service,'package.json'));mongoose=req('mongoose');express=req('express');const dotenv=req('dotenv');
 let env={};if(!process.env.SHMS_TEST_MONGO_URI)env=dotenv.parse(readFileSync(join(service,'.env')));
 const uri=process.env.SHMS_TEST_MONGO_URI||env.MONGODB_URI;
 need(typeof uri==='string'&&/^mongodb:\/\/(?:[^@/?\s]+@)?(?:localhost|127\.0\.0\.1)(?::\d+)?(?:\/[^?\s]*)?(?:\?[^\s]*)?$/.test(uri),'LOCAL_SINGLE_HOST_MONGO_URI_REQUIRED');
 need(/^shms_s1_staff_test_\d+_[a-f0-9]{12}$/.test(dbName),'UNSAFE_TEST_DATABASE_NAME');
 await mongoose.connect(uri,{dbName,autoCreate:false,autoIndex:false,serverSelectionTimeoutMS:5000});db=mongoose.connection.db;
 need(db?.databaseName===dbName,'DATABASE_NAME_MISMATCH');const hello=await db.admin().command({hello:1});need(!!hello.setName&&hello.isWritablePrimary===true,'WRITABLE_REPLICA_SET_REQUIRED');need((await db.listCollections().toArray()).length===0,'TEST_DATABASE_NOT_EMPTY');
 [A,S,R,G,O]=await Promise.all([cls(models+'user-account.model','UserAccount'),cls(models+'staff.model','StaffModel'),cls(models+'roles.model','RoleModel'),cls(models+'role-assignment.model','RoleAssignmentModel'),cls(models+'otp-challenges.model','OtpChallengeModel')]);
 need([A,S,R,G,O].every(x=>x.db===mongoose.connection&&x.db.db.databaseName===dbName),'MODEL_DATABASE_MISMATCH');owned=true;
 for(const m of [A,S,R,G,O]){await m.createCollection();await m.createIndexes();}
 const emailIndexes=await db.collection('user_accounts').listIndexes().toArray();if(!emailIndexes.some(x=>x.key?.email===1&&x.unique===true))await db.collection('user_accounts').createIndex({email:1},{unique:true,partialFilterExpression:{email:{$type:'string'}},name:'uq_test_email_string'});
 await db.createCollection('audit_events');
 hasher=new (await cls(sec+'bcrypt-password-hasher','BcryptPasswordHasher'))();fixtureHash=await hasher.hash(password());
 const ar=new (await cls(repos+'mongo-staff-authorization.repository','MongoStaffAuthorizationRepository'))();authz=new (await cls(uc+'require-staff-permission.use-case','RequireStaffPermissionUseCase'))(ar);scope=new (await cls(uc+'resolve-staff-facility-scope.use-case','ResolveStaffFacilityScopeUseCase'))(ar);
 roles=new (await cls(uc+'list-role-catalog.use-case','ListRoleCatalogUseCase'))(new (await cls(repos+'mongo-role-catalog.repository','MongoRoleCatalogRepository'))());
 create=(await cls('main/create-staff-account-module','createStaffAccountModule'))({passwordHasher:hasher,staffAuthorization:ar,requireStaffPermissionUseCase:authz}).createStaffAccountUseCase;
 read=(await cls('main/create-staff-acount-read-module','createStaffAccountReadModule'))({resolveStaffFacilityScopeUseCase:scope,requireStaffPermissionUseCase:authz});
 const kp=generateKeyPairSync('rsa',{modulusLength:2048,privateKeyEncoding:{type:'pkcs8',format:'pem'},publicKeyEncoding:{type:'spki',format:'pem'}});const cfg={keyId:'integration-test',issuer:'shms-test',audience:'shms-test'};
 issuer=new (await cls(sec+'jwt-access-token-issuer','JwtAccessTokenIssuer'))({...cfg,privateKeyPem:kp.privateKey,expiresInSeconds:3600});
 authenticate=new (await cls(uc+'authenticate-access-token.use-case','AuthenticateAccessTokenUseCase'))(new (await cls(sec+'jose-access-token-verifier','JoseAccessTokenVerifier'))({...cfg,publicKeyPem:kp.publicKey}),new (await cls(repos+'mongo-current-account.repository','MongoCurrentAccountRepository'))());
 verifyCredentials=new (await cls(uc+'verify-credentials.use-case','VerifyCredentialsUseCase'))(new (await cls(repos+'mongo-user-account.repository','MongoUserAccountRepository'))(),new (await cls(sec+'bcrypt-password-verifier','BcryptPasswordVerifier'))(),{maxFailedAttempts:5,lockDurationMs:60000});
 fac=oid();fac2=oid();dept=oid();admin=await seedStaff();limited=await seedStaff();foreign=await seedStaff({facility:fac2,jobType:'DOCTOR'});doctor=await seedStaff({jobType:'DOCTOR'});nurse=await seedStaff({jobType:'NURSE'});
 localRole=await seedRole(fac,['iam.staff.create','iam.staff.read','iam.role.read','cfg.facility.read','dia.catalog.read','dia.catalog.manage','bil.invoice.read','cln.record.read']);globalRole=await seedRole(null,['iam.staff.read']);inactiveRole=await seedRole(fac,['iam.role.read'],'INACTIVE');foreignRole=await seedRole(fac2,['iam.staff.create','iam.staff.read','iam.role.read']);
 await grant(admin,localRole);await grant(foreign,foreignRole);await grant(doctor,await seedRole(fac,['cln.record.read']));
 const pa=await A.create({phone:phone(),password:fixtureHash,accountType:'PATIENT',status:'ACTIVE',verifiedAt:new Date(),tokenVersion:0});patient={accountId:hex(pa._id),phone:pa.phone};
 for(const f of [admin,limited,foreign,doctor,nurse])f.token=await token(f);patient.token=await token(patient,'PATIENT');
 const protector=new (await cls(sec+'hmac-otp-protector','HmacOtpProtector'))(randomBytes(32).toString('hex'));sendLog=new Map();failPhones=new Set();const sender={send:async x=>{sendLog.set(x.challengeId,{phone:x.phone,code:x.code});if(failPhones.has(x.phone))throw new Error('MOCK_SMS_FAILURE');}};
 activation=await (await cls('main/create-staff-activation-module','createStaffActivationModule'))({passwordHasher:hasher,codeHasher:protector,sender});
 // Direct tests of business logic deliberately bypass limiters, HTTP tests above use real Mongo limiters.
 activationCrypto=(await cls(sec+'create-staff-activation-crypto','createStaffActivationCrypto'))(protector);activationRepo=new (await cls(repos+'mongo-staff-activation.repository','MongoStaffActivationRepository'))();activationRequestRepo=new (await cls(repos+'mongo-staff-activation-request.repository','MongoStaffActivationRequestRepository'))();
 const noLimits={consumeRequest:async()=>{},consumeVerify:async()=>{},consumeIngress:async()=>{}};
 activationRequest=new (await cls(uc+'request-staff-activation.use-case','RequestStaffActivationUseCase'))(activationRequestRepo,activationCrypto,sender,noLimits);activationVerify=new (await cls(uc+'activate-staff-account.use-case','ActivateStaffAccountUseCase'))(activationRepo,activationCrypto,hasher,noLimits);
 const deps={authenticateAccessTokenUseCase:authenticate,resolveStaffFacilityScopeUseCase:scope,requireStaffPermissionUseCase:authz};
 const app=express(),router=express.Router(),authenticateMiddleware=(await cls(mw+'authenticate.middleware','createAuthenticateMiddleware'))(authenticate);
 const rateLimit=req('express-rate-limit').rateLimit;
 (await cls(routes+'register-role-catalog.route','registerRoleCatalogRoute'))(router,authenticateMiddleware,{...deps,listRoleCatalogUseCase:roles});
 (await cls(routes+'register-create-staff-account.route','registerCreateStaffAccountRoute'))(router,authenticateMiddleware,{...deps,createStaffAccountUseCase:create},{allowedOrigins:[origin],limiter:rateLimit({windowMs:60000,limit:10,standardHeaders:'draft-8',legacyHeaders:false})});
 (await cls(routes+'register-staff-account-read.routes','registerStaffAccountReadRoutes'))(router,authenticateMiddleware,read);
 router.use('/staff-activation',(await cls(routes+'staff-activation.routes','createStaffActivationRouter'))(activation));
 router.use((await load(mw+'authorization-error.middleware')).authorizationErrorHandler);router.use((await load(mw+'auth-error.middleware')).authErrorHandler);app.use('/auth',router);
 keys=Object.fromEntries(['s2','s3','s4','s6'].map(k=>[k,randomBytes(32).toString('hex')]));const cat=await cls(routes+'s2-catalog-authorization.routes','createS2CatalogAuthorizationRouter');const reg=await load('domain/authorization/permission-registry');
 app.use('/internal/s2/catalog',cat(deps,keys.s2));app.use('/internal/s4/catalog',cat(deps,keys.s4,reg.S4_PERMISSIONS));
 const s4uc=new (await cls(uc+'verify-diagnostic-staff.use-case','VerifyDiagnosticStaffUseCase'))(new (await cls(uc+'authorize-s2-catalog.use-case','AuthorizeS2CatalogUseCase'))(deps),new (await cls(repos+'mongo-diagnostic-staff-directory','MongoDiagnosticStaffDirectory'))());app.use('/internal/s4/staff',(await cls(routes+'s4-staff-verification.routes','createS4StaffVerificationRouter'))(s4uc,keys.s4));
 const s3uc=new (await cls(uc+'authorize-s3-clinical.use-case','AuthorizeS3ClinicalUseCase'))(deps,new (await cls(repos+'mongo-clinical-doctor.repository','MongoClinicalDoctorRepository'))(mongoose.connection));app.use('/internal/s3/clinical',(await cls(routes+'s3-clinical-authorization.routes','createS3ClinicalAuthorizationRouter'))(s3uc,keys.s3));
 app.use('/internal/s6/billing',(await cls(routes+'s6-billing-authorization.routes','createS6BillingAuthorizationRouter'))(deps,keys.s6));
 await new Promise((res,rej)=>{server=app.listen(0,'127.0.0.1',res);server.once('error',rej);});base=`http://127.0.0.1:${server.address().port}`;
}
function record(t,status,detail=''){rows.push({id:t.id,name:t.name,status,detail});originalLog(`${status} ${t.id} | ${t.name}${detail?' | '+detail:''}`);}
try{
 // Source currently contains debug console.log(code) and other raw logs. Suppress application logs in this dedicated process only.
 console.log=()=>{};console.error=()=>{};console.warn=()=>{};
 await setup();originalLog('Isolated staff test database ready; local HTTP server; mock SMS only.');
 for(const t of tests){try{await t.fn();record(t,'PASS');}catch(e){record(t,'FAIL',safe(e));}}
}catch(e){blocker=safe(e);originalError('BLOCKED:',blocker);}
finally{
 for(const t of tests)if(!rows.some(r=>r.id===t.id))record(t,'SKIP',blocker||'NOT_EXECUTED');
 if(server){server.closeAllConnections?.();await new Promise(r=>server.close(r));}
 if(owned&&db?.databaseName===dbName&&/^shms_s1_staff_test_\d+_[a-f0-9]{12}$/.test(dbName)){try{await db.dropDatabase();cleanup='Test database removed';}catch(e){cleanup='Test database retained: '+safe(e);}}else if(db)cleanup='No cleanup attempted (database not verified as owned)';
 if(mongoose)try{await mongoose.disconnect();}catch{}
 console.log=originalLog;console.error=originalError;console.warn=originalWarn;
 const summary={total:rows.length,pass:rows.filter(x=>x.status==='PASS').length,fail:rows.filter(x=>x.status==='FAIL').length,skip:rows.filter(x=>x.status==='SKIP').length};
 mkdirSync(reportDir,{recursive:true});writeFileSync(join(reportDir,'report.json'),JSON.stringify({runId,testDatabase:dbName,scope:'S1 staff use cases and selected actual HTTP routers; isolated DB; mock SMS; ephemeral JWT and service keys',blocker,cleanup,summary,results:rows},null,2));
 const csv=v=>'"'+String(v??'').replaceAll('"','""')+'"';writeFileSync(join(reportDir,'report.csv'),'id,name,status,detail\n'+rows.map(r=>[r.id,r.name,r.status,r.detail].map(csv).join(',')).join('\n')+'\n');
 originalLog('Summary:',JSON.stringify(summary));originalLog('Cleanup:',cleanup);originalLog('Report:',reportDir);process.exitCode=summary.fail||summary.skip||cleanup.startsWith('Test database retained')?1:0;
}
