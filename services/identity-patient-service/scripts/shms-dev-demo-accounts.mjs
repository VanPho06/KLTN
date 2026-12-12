/** Offline, additive, synthetic seed for local SHMS Dev. Run with tsx from S1. */
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import mongoose,{Types} from 'mongoose';
import { parse } from 'dotenv';
import bcrypt from 'bcryptjs';
import { UserAccount } from '../src/infrastructure/database/mongoose/models/user-account.model.ts';
import { StaffModel } from '../src/infrastructure/database/mongoose/models/staff.model.ts';
import { RoleModel } from '../src/infrastructure/database/mongoose/models/roles.model.ts';
import { RoleAssignmentModel } from '../src/infrastructure/database/mongoose/models/role-assignment.model.ts';
import { DEFAULT_ROLE_PERMISSIONS, DEFAULT_ROLE_NAMES, MANAGER_BASE, ROLE_JOB, defaultRoleScope, samePermissions } from '../src/domain/authorization/default-role-permissions.ts';
import { SeedError, need, id, phone, selectedRoster, localUri, parsePasswords, validGrant, exactGrants } from './shms-dev-demo-policy.mjs';
const oid=v=>new Types.ObjectId(id(v));
const str=v=>v==null?null:String(v);
const sorted=v=>[...v].sort();
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const txOptions={readConcern:{level:'snapshot'},writeConcern:{w:'majority'},readPreference:'primary',maxCommitTimeMS:10000};
const serviceDir=process.cwd(),repoRoot=resolve(serviceDir,'../..');
const s1EnvPath=resolve(serviceDir,'.env'),s2EnvPath=resolve(serviceDir,'../access-service/.env');
let accessConn;
function readEnv(path){need(statSync(path).isFile(),'DEV_ENV_FILE_REQUIRED');return parse(readFileSync(path));}
async function connect(){
 need(serviceDir.replaceAll('\\','/').endsWith('/services/identity-patient-service'),'RUN_FROM_S1_DIRECTORY');
 const e1=readEnv(s1EnvPath),e2=readEnv(s2EnvPath);
 need(![process.env.NODE_ENV,e1.NODE_ENV,e2.NODE_ENV].some(v=>v?.trim().toLowerCase()==='production'),'PRODUCTION_REFUSED');
 const u1=localUri(e1.MONGODB_URI,'shms_identity_patient'),u2=localUri(e2.MONGODB_URI,'shms_access');
 console.log('DEV_DB_TARGETS',JSON.stringify({S1:new URL(u1).host+'/shms_identity_patient',S2:new URL(u2).host+'/shms_access'}));
 // Explicitly use local .env files, not inherited connection variables.
 await mongoose.connect(u1,{autoIndex:false,autoCreate:false,serverSelectionTimeoutMS:5000});
 accessConn=await mongoose.createConnection(u2,{autoIndex:false,autoCreate:false,serverSelectionTimeoutMS:5000}).asPromise();
 const db=mongoose.connection.db,access=accessConn.db;
 need(db?.databaseName==='shms_identity_patient'&&access?.databaseName==='shms_access','WRONG_DATABASE');
 return {db,access};
}
async function listInventory(db,access){
 const facilities=await access.collection('facilities').find({status:'ACTIVE'},{projection:{_id:1,name:1,facilityCode:1,timezone:1}}).sort({_id:1}).limit(101).toArray();need(facilities.length<=100,'FACILITY_LIMIT');
 for(const f of facilities){
  console.log('\nFACILITY',String(f._id),f.name??'',f.facilityCode??'');
  const rows=await access.collection('specialties').find({facilityId:f._id,status:'ACTIVE'},{projection:{_id:1,name:1,specialtyCode:1,departmentId:1}}).sort({specialtyCode:1,_id:1}).limit(501).toArray();need(rows.length<=500,'SPECIALTY_LIMIT');
  console.table(rows.map(r=>({specialtyId:String(r._id),code:r.specialtyCode,name:r.name,departmentId:String(r.departmentId)})));
  const staff=await db.collection('staff').countDocuments({facilityId:f._id});console.log('STAFF_COUNT',staff);
 }
 const rows=await db.collection('user_accounts').find({phone:{$in:selectedRoster('all').map(r=>phone(r[0]))}},{projection:{_id:1,phone:1,staffId:1,status:1,accountType:1}}).sort({phone:1}).toArray();
 console.table(rows.map(r=>({phone:r.phone,status:r.status,type:r.accountType,staffId:str(r.staffId)})));console.log('DEV_DEMO_INVENTORY_PASS');
}
async function target(access,mode,args){
 const facilityId=id(args[0]),f=oid(facilityId);
 const facility=await access.collection('facilities').findOne({_id:f,status:'ACTIVE'},{projection:{_id:1,name:1,timezone:1}});
 need(facility,'FACILITY_NOT_ACTIVE');
 need(facility.timezone==='Asia/Ho_Chi_Minh','FACILITY_TIMEZONE_UNEXPECTED');
 const specs={};
 if(mode==='all'){
  const specIds=args.slice(1).map(id);need(new Set(specIds).size===3,'SPECIALTY_IDS_MUST_DIFFER');
  for(const [i,label] of ['noi','tim','tmh'].entries()){
   const spec=await access.collection('specialties').findOne({_id:oid(specIds[i]),facilityId:f,status:'ACTIVE'},{projection:{_id:1,name:1,specialtyCode:1,departmentId:1}});
   need(spec&&spec.departmentId instanceof Types.ObjectId,'SPECIALTY_NOT_ACTIVE_'+label);
   const dept=await access.collection('departments').findOne({_id:spec.departmentId,facilityId:f,status:'ACTIVE'},{projection:{_id:1,name:1,departmentCode:1}});
   need(dept,'DEPARTMENT_NOT_ACTIVE_'+label);
   specs[label]={id:String(spec._id),name:spec.name,code:spec.specialtyCode,departmentId:String(dept._id),departmentName:dept.name};
  }
 }
 return {facilityId,facilityName:facility.name,mode,specs};
}
async function assertStorage(db){
 const names=['user_accounts','staff','roles','role_assignments','audit_events'];
 const existing=await db.listCollections({name:{$in:names}},{nameOnly:true}).toArray();need(names.every(n=>existing.some(c=>c.name===n)),'S1_COLLECTIONS_MISSING');
 const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
 for(const [name,key,partial] of [
  ['user_accounts',{phone:1},null],
  ['user_accounts',{staffId:1},{staffId:{$type:'objectId'}}],
  ['staff',{facilityId:1,staffCode:1},null],
  ['roles',{facilityId:1,roleCode:1},null],
  ['role_assignments',{facilityId:1,accountId:1,roleId:1,'scope.type':1,'scope.departmentId':1},{status:'ACTIVE'}],
 ]){
  const indexes=await db.collection(name).listIndexes().toArray();
  need(indexes.some(i=>i.unique===true&&!i.sparse&&equal(i.key,key)&&equal(i.partialFilterExpression??null,partial)&&(!i.collation||i.collation.locale==='simple')),'REQUIRED_UNIQUE_INDEX_MISSING_'+name);
 }
}
async function plan(db,t,s){
 const f=oid(t.facilityId),rows=selectedRoster(t.mode),neededRoles=sorted(new Set(rows.flatMap(r=>[...(MANAGER_BASE[r[2]]?[MANAGER_BASE[r[2]]]:[]),r[2]])));
 const roles=[];const at=new Date();
 for(const code of neededRoles){
  const expected=DEFAULT_ROLE_PERMISSIONS[code];need(expected,'UNKNOWN_DEFAULT_ROLE_'+code);
  const found=await db.collection('roles').find({facilityId:f,roleCode:code},{session:s}).limit(2).toArray();
  const r=found[0];const ok=found.length===1&&r.status==='ACTIVE'&&Array.isArray(r.permissionsCode)&&samePermissions(r.permissionsCode,expected);
  roles.push({code,action:!r?'CREATE':ok?'KEEP':'CONFLICT',roleId:str(r?._id),version:r?.version??null,permissions:sorted(expected),...(r&&!ok?{reason:'ROLE_NOT_STANDARD_OR_INACTIVE'}:{})});
 }
 const roleMap=new Map(roles.map(r=>[r.code,r]));const accounts=[];
 for(const [n,name,code,label] of rows){
  const p=phone(n),staffCode=`DEMO-DEV-${String(n).padStart(2,'0')}`,jobType=ROLE_JOB[code];
  const spec=label?t.specs[label]:null,departmentId=spec?.departmentId??null,specialtyIds=spec?[spec.id]:[];
  const codes=[...(MANAGER_BASE[code]?[MANAGER_BASE[code]]:[]),code];
  const grants=codes.map(c=>({code:c,roleId:roleMap.get(c).roleId,type:defaultRoleScope(c),departmentId:defaultRoleScope(c)==='DEPARTMENT'?departmentId:null}));
  const a=await db.collection('user_accounts').findOne({phone:p},{session:s,projection:{_id:1,staffId:1,phone:1,status:1,accountType:1,verifiedAt:1,version:1}});
  const sameCode=await db.collection('staff').findOne({facilityId:f,staffCode},{session:s,projection:{_id:1,userAccountId:1}});
  let st=null,actual=[],action='CREATE',reason=null;
  if(a){
   st=a.staffId?await db.collection('staff').findOne({_id:a.staffId},{session:s,projection:{_id:1,facilityId:1,staffCode:1,fullName:1,userAccountId:1,departmentId:1,specialtyIds:1,jobType:1,status:1,version:1}}):null;
   const gs=await db.collection('role_assignments').find({accountId:a._id,status:'ACTIVE'},{session:s}).sort({_id:1}).limit(101).toArray();
   need(gs.length<=100,'ASSIGNMENT_LIMIT_'+p);
   actual=gs.map(g=>({id:String(g._id),roleId:String(g.roleId),facilityId:String(g.facilityId),type:g.scope?.type,departmentId:str(g.scope?.departmentId),version:g.version,active:validGrant(g,at)}));
   const compatible=a.accountType==='STAFF'&&a.status==='ACTIVE'&&a.verifiedAt instanceof Date&&st&&st.status==='ACTIVE'&&String(st.userAccountId)===String(a._id)&&String(st.facilityId)===t.facilityId&&st.jobType===jobType&&str(st.departmentId)===departmentId&&Array.isArray(st.specialtyIds)&&JSON.stringify(sorted(st.specialtyIds.map(String)))===JSON.stringify(sorted(specialtyIds))&&(!sameCode||String(sameCode._id)===String(st._id))&&actual.every(g=>g.active&&g.facilityId===t.facilityId)&&grants.every(g=>g.roleId&&roleMap.get(g.code).action==='KEEP')&&exactGrants(actual,grants);
   action=compatible?'KEEP':'CONFLICT';if(!compatible)reason='EXISTING_PHONE_ACCOUNT_SCOPE_OR_GRANTS_MISMATCH';
  }else if(sameCode){action='CONFLICT';reason='STAFF_CODE_IN_USE';}
  accounts.push({phone:p,name,staffCode,jobType,departmentId,specialtyIds,grants,action,reason,accountId:str(a?._id),staffId:str(st?._id),accountVersion:a?.version??null,staffVersion:st?.version??null,actualGrants:actual});
 }
 return {contract:'SHMS_DEV_DEMO_ACCOUNTS_V1',target:t,roles,accounts};
}
function show(p){console.log('FACILITY',p.target.facilityId,p.target.facilityName);console.table(Object.entries(p.target.specs).map(([key,s])=>({key,specialty:s.name,department:s.departmentName,id:s.id})));console.table(p.roles.map(r=>({role:r.code,action:r.action,reason:r.reason??''})));console.table(p.accounts.map(a=>({phone:a.phone,name:a.name,jobType:a.jobType,roles:a.grants.map(g=>g.code).join(' + '),action:a.action,reason:a.reason??''})));console.log('DEV_DEMO_PLAN_HASH',hash(p));}
function noConflicts(p){need(![...p.roles,...p.accounts].some(x=>x.action==='CONFLICT'),'DEV_DEMO_CONFLICT_NO_WRITES');}
async function snapshot(db,t){const s=await mongoose.startSession();try{return await s.withTransaction(()=>plan(db,t,s),txOptions);}finally{await s.endSession();}}
function inputPasswords(path){
 if(path==='-'){const raw=readFileSync(0);need(raw.length<=65536,'INVALID_CREDENTIAL_INPUT');return parsePasswords(raw.toString('utf8'));}
 const file=realpathSync(path),root=realpathSync(repoRoot),r=relative(root,file);
 need(r.startsWith('..')||isAbsolute(r),'CREDENTIAL_FILE_MUST_BE_OUTSIDE_REPO');
 need(statSync(file).isFile()&&statSync(file).size<=65536,'INVALID_CREDENTIAL_FILE');
 return parsePasswords(readFileSync(file,'utf8'));
}
function audit(f,action,targetType,targetId,metadata){const now=new Date();return {facilityId:f,actorId:null,actorRoleSnapshot:'SYSTEM_LOCAL_DEMO_BOOTSTRAP',action,targetType,targetId,outcome:'SUCCESS',reason:'Synthetic Dev demo account seed; no production data',correlationId:randomUUID(),occurredAt:now,createdAt:now,metadata};}
async function apply(db,access,t,before,expected,credentialFile){
 noConflicts(before);need(/^[a-f0-9]{64}$/.test(expected)&&hash(before)===expected,'PLAN_HASH_MISMATCH');
 const passwords=inputPasswords(credentialFile),hashes=new Map();
 // All new credentials are validated and hashed before writing anything; no password is printed.
 for(const a of before.accounts){const pwd=passwords.get(a.phone);if(a.action==='CREATE'){need(pwd,'MISSING_PASSWORD_'+a.phone);hashes.set(a.phone,await bcrypt.hash(pwd,12));}else if(pwd){const stored=await db.collection('user_accounts').findOne({_id:oid(a.accountId)},{projection:{password:1}});need(typeof stored?.password==='string'&&await bcrypt.compare(pwd,stored.password),'EXISTING_PASSWORD_MISMATCH_'+a.phone);}}
 passwords.clear();
 const s=await mongoose.startSession();
 try{await s.withTransaction(async()=>{
  const freshTarget=await target(access,t.mode,t.mode==='all'?[t.facilityId,t.specs.noi.id,t.specs.tim.id,t.specs.tmh.id]:[t.facilityId]);
  const current=await plan(db,freshTarget,s);need(hash(current)===expected,'PLAN_CHANGED_NO_WRITES');noConflicts(current);
  const F=oid(t.facilityId),roleIds=new Map(),identityIds=new Map();
  for(const r of current.roles){if(r.action==='KEEP'){roleIds.set(r.code,oid(r.roleId));continue;}const role=new RoleModel({facilityId:F,roleCode:r.code,name:DEFAULT_ROLE_NAMES[r.code],description:'SHMS local synthetic demo',status:'ACTIVE',systemRole:false,permissionsCode:r.permissions});await role.save({session:s});roleIds.set(r.code,role._id);await db.collection('audit_events').insertOne(audit(F,'DEV_DEMO_ROLE_CREATED','ROLE',String(role._id),{roleCode:r.code}),{session:s});}
  for(const a of current.accounts)identityIds.set(a.phone,a.action==='KEEP'?{accountId:oid(a.accountId),staffId:oid(a.staffId)}:{accountId:new Types.ObjectId(),staffId:new Types.ObjectId()});
  const admin=identityIds.get(phone(1));need(admin,'DEMO_ADMIN_REQUIRED');
  for(const a of current.accounts){if(a.action==='KEEP')continue;const {accountId,staffId}=identityIds.get(a.phone),now=new Date();
   await new UserAccount({_id:accountId,phone:a.phone,password:hashes.get(a.phone),accountType:'STAFF',staffId,status:'ACTIVE',verifiedAt:now,failedLoginCount:0,lockedUntil:null,tokenVersion:0}).save({session:s});
   await new StaffModel({_id:staffId,facilityId:F,staffCode:a.staffCode,fullName:`[DEMO DEV] ${a.name}`,userAccountId:accountId,jobType:a.jobType,departmentId:a.departmentId?oid(a.departmentId):null,specialtyIds:a.specialtyIds.map(oid),licenseNo:a.jobType==='DOCTOR'?`DEMO-NOT-A-LICENSE-${Number(a.phone)}`:null,contact:{phone:a.phone,email:null},status:'ACTIVE'}).save({session:s});
   for(const g of a.grants){const roleId=roleIds.get(g.code);need(roleId,'ROLE_MISSING_'+g.code);await new RoleAssignmentModel({facilityId:F,accountId,roleId,scope:{type:g.type,departmentId:g.departmentId?oid(g.departmentId):null},effectiveFrom:now,effectiveTo:null,assignedBy:admin.staffId,revokedAt:null,revokedBy:null,status:'ACTIVE'}).save({session:s});}
   await db.collection('audit_events').insertOne(audit(F,'DEV_DEMO_ACCOUNT_CREATED','STAFF',String(staffId),{staffCode:a.staffCode,roleCodes:a.grants.map(g=>g.code),accountId:String(accountId)}),{session:s});
  }
 },txOptions);}finally{hashes.clear();await s.endSession();}
 const after=await snapshot(db,t);need(after.accounts.every(a=>a.action==='KEEP')&&after.roles.every(r=>r.action==='KEEP'),'VERIFY_FAILED_AFTER_COMMIT_DO_NOT_REAPPLY_BLINDLY');
 console.log('DEV_DEMO_ACCOUNTS_APPLY_PASS',JSON.stringify({created:before.accounts.filter(a=>a.action==='CREATE').length,kept:before.accounts.filter(a=>a.action==='KEEP').length,verified:after.accounts.length}));
}
async function main(){
 const [cmd,...argv]=process.argv.slice(2);need(['inventory','plan','apply','verify'].includes(cmd),'USAGE_inventory_plan_apply_verify');
 const {db,access}=await connect();
 if(cmd==='inventory'){need(argv.length===0,'INVALID_ARGUMENT_COUNT');return listInventory(db,access);}
 const [mode,...rest]=argv;need(['frontdesk','all'].includes(mode),'INVALID_MODE');const argc=mode==='all'?4:1;need(rest.length===argc+(cmd==='apply'?3:0),'INVALID_ARGUMENT_COUNT');
 const t=await target(access,mode,rest.slice(0,argc));await assertStorage(db);const p=await snapshot(db,t);show(p);noConflicts(p);
 if(cmd==='plan'){console.log('DEV_DEMO_PLAN_PASS_NO_WRITES');return;}
 if(cmd==='verify'){need(p.roles.every(r=>r.action==='KEEP')&&p.accounts.every(a=>a.action==='KEEP'),'DEV_DEMO_VERIFY_INCOMPLETE');console.log('DEV_DEMO_ACCOUNTS_VERIFY_PASS',p.accounts.length);return;}
 const [expected,file,confirm]=rest.slice(argc);need(confirm==='CONFIRM_LOCAL_DEV_ONLY','EXPLICIT_CONFIRMATION_REQUIRED');await apply(db,access,t,p,expected,file);
}
main().catch(e=>{console.error('DEV_DEMO_ACCOUNTS_FAILED',e instanceof SeedError?e.message:`${e?.name??'Error'} (details suppressed; no secrets logged)`);process.exitCode=1;}).finally(async()=>{await accessConn?.close();await mongoose.disconnect();});
