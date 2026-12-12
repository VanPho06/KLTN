/** Explicit offline local/demo RBAC migration. Never mounted as an HTTP route. */
import 'dotenv/config';
import { parse } from 'dotenv';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import mongoose,{Types,type ClientSession,type mongo} from 'mongoose';
import bcrypt from 'bcryptjs';
import { UserAccount } from '../src/infrastructure/database/mongoose/models/user-account.model.js';
import { StaffModel } from '../src/infrastructure/database/mongoose/models/staff.model.js';
import { RoleModel } from '../src/infrastructure/database/mongoose/models/roles.model.js';
import { RoleAssignmentModel } from '../src/infrastructure/database/mongoose/models/role-assignment.model.js';
import { DEFAULT_ROLE_CODES, DEFAULT_ROLE_NAMES, DEFAULT_ROLE_PERMISSIONS, MANAGER_BASE, ROLE_JOB, defaultRoleScope, samePermissions, type DefaultRoleCode } from '../src/domain/authorization/default-role-permissions.js';
import { PERMISSION_CODES,SUPERVISION_PERMISSIONS } from '../src/domain/authorization/permission-registry.js';
type Db=NonNullable<typeof mongoose.connection.db>;
type Doc=mongo.WithId<mongo.Document>;
const oid=(v:string)=>{if(!/^[a-f0-9]{24}$/i.test(v))throw Error('INVALID_OBJECT_ID');return new Types.ObjectId(v);};
const h=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const sorted=(a:readonly string[])=>[...a].sort();
const demoFacility='65d000000000000000000001',demoDept='65d000000000000000000010',demoSpecialty='65d000000000000000000021',demoAdmin='65d000000000000000000003';
const legacyAdmin='65d000000000000000000004',legacyDoctor='65d000000000000000000006';
const oldRegistry=PERMISSION_CODES.filter(p=>!(SUPERVISION_PERMISSIONS as readonly string[]).includes(p)&&p!=='apt.appointment.no-show'&&p!=='apt.journey.apply'&&p!=='vis.visit.close');
const oldDoctor=oldRegistry.filter(p=>p.startsWith('cln.')||p.startsWith('que.entry.')||(p.startsWith('cfg.')&&p.endsWith('.read'))||['iam.staff.read','apt.schedule.read','apt.slot.read','apt.appointment.read','vis.visit.read','dia.result.doctor-read','dia.result.acknowledge','pha.catalog.read','bil.price.read'].includes(p));
const demoRows=[
 [5,'MANAGER','Quản lý cơ sở'],[6,'RECEPTIONIST','Lễ tân'],[7,'NURSE','Điều dưỡng'],[8,'DIAGNOS','Kỹ thuật viên CLS'],[9,'PHARMACIST','Dược sĩ'],[10,'CASHIER','Thu ngân'],[11,'RECEPTION_MANAGER','Trưởng tiếp nhận'],[12,'CLINICAL_MANAGER','Trưởng khoa'],[13,'NURSING_MANAGER','Điều dưỡng trưởng'],[14,'MANAGER_DIAGNOS','Trưởng CLS'],[15,'PHARMACY_MANAGER','Trưởng kho thuốc'],[16,'BILLING_MANAGER','Trưởng thu ngân'],
] as const;
function demoIdentity(n:number){const phone=String(n).padStart(10,'0');return {phone,staffId:oid(h(`SHMS-RBAC-V1-STAFF-${phone}`).slice(0,24)),accountId:oid(h(`SHMS-RBAC-V1-ACCOUNT-${phone}`).slice(0,24)),staffCode:`DEMO-RBAC-${n}`};}
function localUri(raw:string|undefined,name:string,docker:boolean){
 if(!raw)throw Error('MISSING_'+name);const u=new URL(raw);
 if(u.protocol!=='mongodb:'||u.pathname!==`/${name}`||!(docker?u.hostname==='mongo':['localhost','127.0.0.1','[::1]'].includes(u.hostname))||u.hash)throw Error('RBAC_LOCAL_DATABASE_REQUIRED');
 if(docker&&(!/^shms_s[12]$/.test(u.username)||u.port!=='27017'||!u.password))throw Error('RBAC_DOCKER_SCOPE_DENIED');return raw;
}
function codeOf(v:string):DefaultRoleCode {if(!Object.hasOwn(DEFAULT_ROLE_PERMISSIONS,v))throw Error('UNKNOWN_DEFAULT_ROLE');return v as DefaultRoleCode;}
function versionOf(r:Doc){if(!Number.isSafeInteger(r.version)||r.version<0)throw Error('INVALID_ROLE_VERSION');return Number(r.version);}
function active(r:Doc,at:Date){return r.status==='ACTIVE'&&r.revokedAt==null&&r.revokedBy==null&&r.effectiveFrom instanceof Date&&r.effectiveFrom<=at&&(r.effectiveTo==null||r.effectiveTo instanceof Date&&r.effectiveTo>at);}
async function assertAdmin(db:Db,f:string,staffId:string,s:ClientSession){
 const staff=await db.collection('staff').findOne({_id:oid(staffId),facilityId:oid(f),status:'ACTIVE',jobType:'ADMIN'},{session:s});
 if(!staff||!(staff.userAccountId instanceof Types.ObjectId))throw Error('ACTIVE_ADMIN_REQUIRED');
 const account=await db.collection('user_accounts').findOne({_id:staff.userAccountId,staffId:staff._id,accountType:'STAFF',status:'ACTIVE'},{session:s,projection:{_id:1}});
 if(!account)throw Error('ACTIVE_ADMIN_REQUIRED');
 const assignments=await db.collection('role_assignments').find({facilityId:oid(f),accountId:account._id,status:'ACTIVE','scope.type':'FACILITY','scope.departmentId':null},{session:s}).toArray();
 const now=new Date();
 const ids=assignments.filter(a=>active(a,now)).map(a=>a.roleId);
 const role=await db.collection('roles').findOne({_id:{$in:ids},status:'ACTIVE',$or:[{facilityId:oid(f)},{facilityId:{$type:'null'}}],permissionsCode:'iam.role.assign'},{session:s});
 if(!role)throw Error('ADMIN_ASSIGN_PERMISSION_REQUIRED');return staff;
}
async function verifyScope(access:Db,f:string,departmentId?:string){
 if(!await access.collection('facilities').findOne({_id:oid(f),status:'ACTIVE'},{projection:{_id:1}}))throw Error('FACILITY_NOT_ACTIVE');
 if(departmentId&&!await access.collection('departments').findOne({_id:oid(departmentId),facilityId:oid(f),status:'ACTIVE'},{projection:{_id:1}}))throw Error('DEPARTMENT_NOT_ACTIVE_IN_FACILITY');
}
function audit(f:string,staffId:string,action:string,targetId:string,metadata:Record<string,unknown>){const now=new Date();return {facilityId:oid(f),actorId:oid(staffId),actorRoleSnapshot:'OFFLINE_RBAC_ADMIN',action,targetType:'ROLE',targetId,outcome:'SUCCESS',reason:'Explicit RBAC V1 migration / grant',correlationId:`rbac-v1-${new Types.ObjectId().toHexString()}`,occurredAt:now,createdAt:now,metadata};}
type RolePlan={code:DefaultRoleCode;action:'CREATE'|'KEEP'|'RENAME'|'UPGRADE'|'CONFLICT';id:string|null;version:number|null;oldCode:string|null;before:string[];after:string[];assignments:string[];reason?:string};
async function planRoles(db:Db,f:string,demo:boolean,s:ClientSession):Promise<RolePlan[]>{
 const rows=await db.collection('roles').find({facilityId:oid(f)},{session:s}).toArray();const out:RolePlan[]=[];
 for(const code of DEFAULT_ROLE_CODES){
  const standard=rows.filter(r=>r.roleCode===code);const legacy=demo&&['ADMIN','DOCTOR'].includes(code)?rows.filter(r=>r.roleCode===`DEPLOY_DEMO_${code}`):[];
  const row=standard[0]??legacy[0];const before=Array.isArray(row?.permissionsCode)?sorted(row.permissionsCode):[];const after=sorted(DEFAULT_ROLE_PERMISSIONS[code]);
  let action:RolePlan['action']='CREATE',reason:string|undefined;let assignments:string[]=[];
  if(row){
   const linked=await db.collection('role_assignments').find({roleId:row._id,status:'ACTIVE'},{session:s,projection:{_id:1,accountId:1,facilityId:1,scope:1,status:1,version:1,effectiveFrom:1,effectiveTo:1,revokedAt:1,revokedBy:1}}).sort({_id:1}).toArray();
   assignments=linked.map(a=>JSON.stringify(a));
   if(standard.length+legacy.length!==1||row.status!=='ACTIVE'||!Array.isArray(row.permissionsCode)){action='CONFLICT';reason='DUPLICATE_OR_INACTIVE_ROLE';}
   else if(legacy.length){
    const expected=code==='ADMIN'?legacyAdmin:legacyDoctor, allowedAccounts=code==='ADMIN'?['65d000000000000000000002']:[1,2,3].map(i=>`65d00000000000000000005${i}`);
    if(String(row._id)!==expected||row.systemRole!==false||!samePermissions(before,code==='ADMIN'?oldRegistry:oldDoctor)||linked.length!==allowedAccounts.length||new Set(linked.map(a=>String(a.accountId))).size!==allowedAccounts.length||linked.some(a=>String(a.facilityId)!==f||!allowedAccounts.includes(String(a.accountId))||a.scope?.type!=='FACILITY'||a.scope?.departmentId!=null||!active(a,new Date()))){action='CONFLICT';reason='LEGACY_ROLE_OR_ASSIGNMENTS_CHANGED';}else action='RENAME';
    }else if(samePermissions(before,after))action='KEEP';
   else if((code==='RECEPTIONIST'||code==='MANAGER')&&row.systemRole===false&&samePermissions(before,after.filter(p=>p!=='vis.visit.close'))){action='UPGRADE';reason='ADD_VISIT_CLOSE_ONLY';}
   else if((code==='DOCTOR'||code==='RECEPTIONIST')&&row.systemRole===false&&samePermissions(before,after.filter(p=>p!=='apt.journey.apply'&&p!=='vis.visit.close'))){action='UPGRADE';reason='ADD_JOURNEY_APPLY_ONLY';}
    else if(code==='RECEPTIONIST'&&row.systemRole===false&&samePermissions(before,after.filter(p=>p!=='apt.appointment.no-show'&&p!=='apt.journey.apply'&&p!=='vis.visit.close'))){action='UPGRADE';reason='ADD_NO_SHOW_AND_JOURNEY_APPLY_ONLY';}
    else if(code==='RECEPTIONIST'&&row.systemRole===false&&samePermissions(before,after.filter(p=>p!=='apt.appointment.no-show'&&p!=='vis.visit.close'))){action='UPGRADE';reason='ADD_APPOINTMENT_NO_SHOW_ONLY';}
   else{action='CONFLICT';reason='EXISTING_ROLE_CUSTOMIZED';}
  }
  out.push({code,action,id:row?String(row._id):null,version:row?versionOf(row):null,oldCode:row?String(row.roleCode):null,before,after,assignments,...(reason?{reason}:{})});
 }
 return out;
}
async function planDemoAccounts(db:Db,s:ClientSession){
 const out=[];
 for(const [n,code,name] of demoRows){const d=demoIdentity(n);const account=await db.collection('user_accounts').findOne({$or:[{_id:d.accountId},{phone:d.phone}]},{session:s,projection:{_id:1,phone:1,staffId:1,accountType:1}});const staff=await db.collection('staff').findOne({$or:[{_id:d.staffId},{facilityId:oid(demoFacility),staffCode:d.staffCode}]},{session:s,projection:{_id:1,userAccountId:1,jobType:1,facilityId:1,staffCode:1}});
  const existing=!!account||!!staff;const same=!!account&&!!staff&&String(account._id)===String(d.accountId)&&String(account.staffId)===String(d.staffId)&&account.phone===d.phone&&account.accountType==='STAFF'&&String(staff._id)===String(d.staffId)&&String(staff.userAccountId)===String(d.accountId)&&staff.jobType===ROLE_JOB[code]&&String(staff.facilityId)===demoFacility&&staff.staffCode===d.staffCode;
  const activeAssignments=existing&&same?await db.collection('role_assignments').find({facilityId:oid(demoFacility),accountId:d.accountId,status:'ACTIVE'},{session:s,projection:{_id:1,roleId:1,scope:1,version:1}}).sort({_id:1}).toArray():[];
  out.push({activeAssignments:activeAssignments.map(a=>JSON.stringify(a)),phone:d.phone,code,name,jobType:ROLE_JOB[code],staffId:String(d.staffId),accountId:String(d.accountId),roles:[...(MANAGER_BASE[code]?[MANAGER_BASE[code]]:[]),code] as DefaultRoleCode[],departmentId:code==='CLINICAL_MANAGER'?demoDept:null,action:existing?(same?'KEEP':'CONFLICT'):'CREATE'});
 }
 return out;
}
async function assertIndexes(db:Db,needStaff:boolean){
 const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
 const r=await db.collection('roles').listIndexes().toArray(),a=await db.collection('role_assignments').listIndexes().toArray();
 if(!r.some(i=>i.unique===true&&same(i.key,{facilityId:1,roleCode:1})&&!i.partialFilterExpression)||!a.some(i=>i.unique===true&&same(i.key,{facilityId:1,accountId:1,roleId:1,'scope.type':1,'scope.departmentId':1})&&same(i.partialFilterExpression,{status:'ACTIVE'})))throw Error('RBAC_REQUIRED_INDEXES_MISSING');
 if(needStaff){const u=await db.collection('user_accounts').listIndexes().toArray(),st=await db.collection('staff').listIndexes().toArray();if(!u.some(i=>i.unique===true&&same(i.key,{phone:1})&&!i.partialFilterExpression)||!st.some(i=>i.unique===true&&same(i.key,{facilityId:1,staffCode:1})&&!i.partialFilterExpression))throw Error('STAFF_REQUIRED_INDEXES_MISSING');}
}
async function syncRoles(db:Db,f:string,plans:RolePlan[],actor:string,s:ClientSession){
 const ids=new Map<DefaultRoleCode,Types.ObjectId>();
 for(const p of plans){
  if(p.action==='CONFLICT')throw Error('ROLE_CONFLICT_REQUIRES_REVIEW');
  if(p.action==='CREATE'){const role=new RoleModel({facilityId:oid(f),roleCode:p.code,name:DEFAULT_ROLE_NAMES[p.code],description:'SHMS RBAC V1',status:'ACTIVE',systemRole:false,permissionsCode:p.after});await role.save({session:s});ids.set(p.code,role._id);await db.collection('audit_events').insertOne(audit(f,actor,'RBAC_DEFAULT_ROLE_CREATED',String(role._id),{roleCode:p.code,after:p.after}),{session:s});}
  else {const roleId=oid(p.id!);ids.set(p.code,roleId);if(p.action==='UPGRADE'){
   const result=await db.collection('roles').updateOne({_id:roleId,facilityId:oid(f),version:p.version,roleCode:p.code,status:'ACTIVE',systemRole:false},{$set:{permissionsCode:p.after,updatedAt:new Date()},$inc:{version:1}},{session:s});if(result.modifiedCount!==1)throw Error('ROLE_VERSION_CONFLICT');await db.collection('audit_events').insertOne(audit(f,actor,'RBAC_ROLE_PERMISSION_UPGRADED',p.id!,{roleCode:p.code,before:p.before,after:p.after}),{session:s});
  }else if(p.action==='RENAME'){
   const result=await db.collection('roles').updateOne({_id:roleId,facilityId:oid(f),version:p.version,roleCode:p.oldCode,status:'ACTIVE'},{$set:{roleCode:p.code,name:DEFAULT_ROLE_NAMES[p.code],description:'SHMS RBAC V1',permissionsCode:p.after,updatedAt:new Date()},$inc:{version:1}},{session:s});if(result.modifiedCount!==1)throw Error('ROLE_VERSION_CONFLICT');await db.collection('audit_events').insertOne(audit(f,actor,'RBAC_LEGACY_ROLE_MIGRATED',p.id!,{roleCode:p.code,oldCode:p.oldCode,before:p.before,after:p.after}),{session:s});
  }}
 }
 return ids;
}
async function createAssignment(db:Db,f:string,accountId:Types.ObjectId,roleId:Types.ObjectId,code:DefaultRoleCode,dept:string|null,actor:string,s:ClientSession){
 const roleScope=defaultRoleScope(code);if((roleScope==='DEPARTMENT')!==Boolean(dept))throw Error('SCOPE_MISMATCH');
 const row=new RoleAssignmentModel({facilityId:oid(f),accountId,roleId,scope:{type:roleScope,departmentId:dept?oid(dept):null},status:'ACTIVE',effectiveFrom:new Date(),effectiveTo:null,assignedBy:oid(actor),revokedAt:null,revokedBy:null});await row.save({session:s});
 await db.collection('audit_events').insertOne(audit(f,actor,'RBAC_ROLE_GRANTED',String(roleId),{roleCode:code,assignmentId:String(row._id),accountId:String(accountId),departmentId:dept}),{session:s});
}
function requireHash(input:string|undefined,plan:unknown){if(!input||!/^[a-f0-9]{64}$/.test(input)||h(plan)!==input)throw Error('PLAN_HASH_MISMATCH_REVIEW_AGAIN');}
function show(plan:unknown){console.log(JSON.stringify(plan,null,2));console.log('RBAC_PLAN_HASH',h(plan));}
async function main(){
 const [action,...args]=process.argv.slice(2);if(!action||!['demo-plan','demo-apply','catalog-plan','catalog-apply','sync-plan','sync-apply','grant-plan','grant-apply','revoke-plan','revoke-apply'].includes(action))throw Error('INVALID_RBAC_COMMAND');
 if(process.env.NODE_ENV==='production')throw Error('RBAC_OFFLINE_LOCAL_ONLY');const demo=action.startsWith('demo-'),apply=action.endsWith('-apply');
 const raw=process.env.MONGODB_URI;const docker=!!raw&&new URL(raw).hostname==='mongo';if(demo&&!docker)throw Error('DEMO_MIGRATION_ONLY_IN_V1_DOCKER');
 const input: {accessUri?:string; passwords?:Record<string,string>}=docker?JSON.parse(readFileSync(0,'utf8')||'{}'):{};
 const accessUri=localUri(docker?input.accessUri:parse(readFileSync(resolve(process.cwd(),'../access-service/.env'))).MONGODB_URI,'shms_access',docker);
 const identityUri=localUri(raw,'shms_identity_patient',docker);
 await mongoose.connect(identityUri,{autoCreate:false,autoIndex:false,serverSelectionTimeoutMS:5000});
 const accessConn=await mongoose.createConnection(accessUri,{autoCreate:false,autoIndex:false,serverSelectionTimeoutMS:5000}).asPromise();
 try{
  const db=mongoose.connection.db,access=accessConn.db;if(!db||!access||db.databaseName!=='shms_identity_patient'||access.databaseName!=='shms_access')throw Error('WRONG_DB');
  const f=demo?demoFacility:oid(args[0]??'').toHexString();
  if(docker&&f!==demoFacility)throw Error('DOCKER_DEMO_FACILITY_ONLY');
  const actor=demo?demoAdmin:action.startsWith('catalog-')?oid(args[1]??'').toHexString():action.startsWith('grant-')?oid(args[4]??'').toHexString():oid(args[2]??'').toHexString();
  const expected=apply?args.at(-1):undefined;
  const argc=demo?0:action.startsWith('catalog-')?2:action.startsWith('grant-')?5:3;
  if(args.length!==argc+(apply?1:0))throw Error('INVALID_ARGUMENT_COUNT');
  await verifyScope(access,f,demo?demoDept:undefined);
  if(demo&&!await access.collection('specialties').findOne({_id:oid(demoSpecialty),facilityId:oid(f),departmentId:oid(demoDept),status:'ACTIVE'},{projection:{_id:1}}))throw Error('DEMO_SPECIALTY_NOT_ACTIVE');
  const session=await mongoose.startSession();try{await session.withTransaction(async()=>{
   await assertAdmin(db,f,actor,session);await assertIndexes(db,demo);
   if(demo||action.startsWith('catalog-')){
    const roles=await planRoles(db,f,demo,session);const accounts=demo?await planDemoAccounts(db,session):[];
    const plan={kind:demo?'demo':'catalog',facilityId:f,actor,roles,accounts};
    if(!apply){show(plan);return;}
    requireHash(expected,plan);if(demo&&(roles.some(r=>r.action==='CONFLICT')||accounts.some(a=>a.action==='CONFLICT')))throw Error('RBAC_CONFLICT_NO_CHANGES');
    // Hash all passwords before writing any role. Only new synthetic users are created.
    const passwords=new Map<string,string>();for(const a of accounts.filter(a=>a.action==='CREATE')){const v=input.passwords?.[a.phone];if(typeof v!=='string'||!/^([a-f0-9]{48})$/.test(v))throw Error('NEW_DEMO_CREDENTIALS_REQUIRED');passwords.set(a.phone,await bcrypt.hash(v,12));}
    const ids=await syncRoles(db,f,demo?roles:roles.filter(r=>r.action!=='CONFLICT'),actor,session);
    if(!demo&&roles.some(r=>r.action==='CONFLICT'))console.log('RBAC_CUSTOM_ROLES_RETAINED; use sync-plan for one explicitly selected role.');
    for(const a of accounts.filter(a=>a.action==='CREATE')){
      const now=new Date(),staffId=oid(a.staffId),accountId=oid(a.accountId);
      await new UserAccount({_id:accountId,phone:a.phone,password:passwords.get(a.phone)!,accountType:'STAFF',staffId,status:'ACTIVE',verifiedAt:now,failedLoginCount:0,lockedUntil:null,tokenVersion:0}).save({session});
      await new StaffModel({_id:staffId,facilityId:oid(f),staffCode:`DEMO-RBAC-${Number(a.phone)}`,fullName:`[DEMO] ${a.name}`,userAccountId:accountId,jobType:a.jobType,departmentId:a.departmentId?oid(a.departmentId):null,specialtyIds:a.code==='CLINICAL_MANAGER'?[oid(demoSpecialty)]:[],licenseNo:a.code==='CLINICAL_MANAGER'?'DEMO-NOT-A-LICENSE-RBAC':null,contact:{phone:a.phone,email:null},status:'ACTIVE'}).save({session});
      for(const code of a.roles){const roleId=ids.get(code);if(!roleId)throw Error('MISSING_ROLE');await createAssignment(db,f,accountId,roleId,code,code==='CLINICAL_MANAGER'?demoDept:null,actor,session);}
    }
    return;
   }
   if(action.startsWith('sync-')){
    if(docker)throw Error('DEVELOPMENT_ROLE_SYNC_ONLY');
    const code=codeOf(args[1]!);
    const role=await db.collection('roles').findOne({facilityId:oid(f),roleCode:code,status:'ACTIVE'},{session});
    if(!role||role.systemRole===true||!Array.isArray(role.permissionsCode))throw Error('EDITABLE_STANDARD_CODE_REQUIRED');
    const assigned=await db.collection('role_assignments').find({roleId:role._id,status:'ACTIVE'},{session}).sort({_id:1}).toArray();
    for(const a of assigned){
      if(String(a.facilityId)!==f||a.scope?.type!==defaultRoleScope(code)||(defaultRoleScope(code)==='DEPARTMENT'?!a.scope?.departmentId:a.scope?.departmentId!=null))throw Error('EXISTING_ASSIGNMENT_SCOPE_MISMATCH');
      const account=await db.collection('user_accounts').findOne({_id:a.accountId,accountType:'STAFF'},{session,projection:{staffId:1}});
      if(!account||!await db.collection('staff').findOne({_id:account.staffId,userAccountId:account._id,facilityId:oid(f),jobType:ROLE_JOB[code]},{session,projection:{_id:1}}))throw Error('EXISTING_ASSIGNMENT_JOB_MISMATCH');
      if(defaultRoleScope(code)==='DEPARTMENT')await verifyScope(access,f,String(a.scope.departmentId));
    }
    const before=sorted(role.permissionsCode),after=sorted(DEFAULT_ROLE_PERMISSIONS[code]);
    const plan={kind:'sync',facilityId:f,actor,roleCode:code,roleId:String(role._id),version:versionOf(role),before,after,assignments:assigned.map(a=>({id:String(a._id),accountId:String(a.accountId),scope:a.scope,version:a.version}))};
    if(!apply){show(plan);return;}requireHash(expected,plan);if(!samePermissions(before,after)){
      const r=await db.collection('roles').updateOne({_id:role._id,facilityId:oid(f),version:plan.version,status:'ACTIVE',systemRole:{$ne:true}},{$set:{permissionsCode:after,updatedAt:new Date()},$inc:{version:1}},{session});
      if(r.modifiedCount!==1)throw Error('ROLE_VERSION_CONFLICT');await db.collection('audit_events').insertOne(audit(f,actor,'RBAC_STANDARD_ROLE_SYNCED',String(role._id),{roleCode:code,before,after}),{session});
    }return;
   }
   if(action.startsWith('grant-')){
    const staffId=oid(args[1]!),code=codeOf(args[2]!),dept=args[3]==='-'?null:oid(args[3]!).toHexString();
    if(code==='ADMIN'||code==='MANAGER')throw Error('FACILITY_ADMIN_ROLE_GRANT_OUTSIDE_THIS_TOOL');
    if((defaultRoleScope(code)==='DEPARTMENT')!==Boolean(dept))throw Error('SCOPE_MISMATCH');
    if(dept)await verifyScope(access,f,dept);
    const staff=await db.collection('staff').findOne({_id:staffId,facilityId:oid(f),status:'ACTIVE',jobType:ROLE_JOB[code]},{session});if(!staff||!(staff.userAccountId instanceof Types.ObjectId))throw Error('STAFF_JOB_OR_SCOPE_MISMATCH');
    const account=await db.collection('user_accounts').findOne({_id:staff.userAccountId,staffId,status:'ACTIVE',accountType:'STAFF'},{session,projection:{_id:1}});if(!account)throw Error('ACTIVE_ACCOUNT_REQUIRED');
    const role=await db.collection('roles').findOne({facilityId:oid(f),roleCode:code,status:'ACTIVE'},{session});if(!role||!Array.isArray(role.permissionsCode)||!samePermissions(role.permissionsCode,DEFAULT_ROLE_PERMISSIONS[code]))throw Error('STANDARD_ROLE_REQUIRED');
    const base=MANAGER_BASE[code];if(base){const baseRole=await db.collection('roles').findOne({facilityId:oid(f),roleCode:base,status:'ACTIVE'},{session});if(!baseRole||!Array.isArray(baseRole.permissionsCode)||!samePermissions(baseRole.permissionsCode,DEFAULT_ROLE_PERMISSIONS[base]))throw Error('BASE_ROLE_REQUIRED');const grants=await db.collection('role_assignments').find({facilityId:oid(f),roleId:baseRole._id,accountId:account._id,'scope.type':'FACILITY','scope.departmentId':null,status:'ACTIVE'},{session}).toArray();if(!grants.some(g=>active(g,new Date())))throw Error('ACTIVE_BASE_ROLE_REQUIRED');}
    const existing=await db.collection('role_assignments').findOne({facilityId:oid(f),accountId:account._id,roleId:role._id,'scope.type':defaultRoleScope(code),'scope.departmentId':dept?oid(dept):null,status:'ACTIVE'},{session});
    if(existing&&!active(existing,new Date()))throw Error('EXPIRED_OR_REVOKED_ACTIVE_ASSIGNMENT_REQUIRES_REVIEW');
    const plan={kind:'grant',facilityId:f,actor,staffId:String(staffId),accountId:String(account._id),roleCode:code,roleId:String(role._id),roleVersion:versionOf(role),departmentId:dept,action:existing?'KEEP':'CREATE',existingId:existing?String(existing._id):null};
    if(!apply){show(plan);return;}requireHash(expected,plan);if(!existing)await createAssignment(db,f,account._id,role._id,code,dept,actor,session);return;
   }
   const assignment=await db.collection('role_assignments').findOne({_id:oid(args[1]!),facilityId:oid(f),status:'ACTIVE'},{session});if(!assignment)throw Error('ACTIVE_ASSIGNMENT_REQUIRED');
   const role=await db.collection('roles').findOne({_id:assignment.roleId,facilityId:oid(f)},{session});if(!role||!Object.hasOwn(MANAGER_BASE,String(role.roleCode)))throw Error('ONLY_MODULE_MANAGER_REVOKE_SUPPORTED');
   const plan={kind:'revoke',facilityId:f,actor,assignmentId:String(assignment._id),roleCode:String(role.roleCode),accountId:String(assignment.accountId),version:versionOf(assignment),scope:assignment.scope};
   if(!apply){show(plan);return;}requireHash(expected,plan);const now=new Date();const r=await db.collection('role_assignments').updateOne({_id:assignment._id,facilityId:oid(f),status:'ACTIVE',version:plan.version},{$set:{status:'REVOKED',revokedAt:now,revokedBy:oid(actor),updatedAt:now},$inc:{version:1}},{session});if(r.modifiedCount!==1)throw Error('ASSIGNMENT_VERSION_CONFLICT');await db.collection('audit_events').insertOne(audit(f,actor,'RBAC_ROLE_REVOKED',String(role._id),{...plan}),{session});
  },{readPreference:'primary',readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});}finally{await session.endSession();}
  if(apply)console.log('RBAC_V1_DB_APPLY_SUCCESS');
 }finally{await accessConn.close();}
}
main().catch(e=>{const message=e instanceof Error?e.message:'';console.error('RBAC_V1_FAILED',/^[A-Z0-9_]+$/.test(message)?message:e instanceof Error?e.name:'UnknownError');process.exitCode=1;}).finally(()=>mongoose.disconnect());
