import 'dotenv/config';
import mongoose,{Types,type ClientSession} from 'mongoose';
import {randomUUID} from 'node:crypto';
import {digest} from '../src/domain/patient/booking-patient-registration.policy.js';
import {additivePermissions,validId,validVersion} from '../src/domain/patient/patient-profile.policy.js';
import {isPermissionCode} from '../src/domain/authorization/permission-registry.js';
import {DEFAULT_ROLE_PERMISSIONS} from '../src/domain/authorization/default-role-permissions.js';
import {MongoStaffAuthorizationRepository} from '../src/infrastructure/database/mongoose/repositories/mongo-staff-authorization.repository.js';
import {RequireStaffPermissionUseCase} from '../src/application/usecases/require-staff-permission.use-case.js';
import {acquireStaffCreateAuthority} from '../src/infrastructure/database/mongoose/repositories/acquire-staff-create-authority.js';
const additions={RECEPTIONIST:['pat.patient.read','pat.patient.create','pat.patient.update','pat.patient.history.read'],MANAGER:['pat.patient.read','pat.patient.history.read']} as const;
const O=(v:string)=>new Types.ObjectId(v);
const database=()=>{const d=mongoose.connection.db;if(!d||d.databaseName!=='shms_identity_patient')throw Error('WRONG_DATABASE');return d;};
async function actor(facilityId:string,staffId:string){const db=database();const staff=await db.collection('staff').findOne({_id:O(staffId),facilityId:O(facilityId),jobType:'ADMIN',status:'ACTIVE'});if(!staff||!(staff.userAccountId instanceof Types.ObjectId))throw Error('ACTIVE_ADMIN_REQUIRED');
 const account=await db.collection('user_accounts').findOne({_id:staff.userAccountId,accountType:'STAFF',status:'ACTIVE',mustChangePassword:{$ne:true},staffId:O(staffId)});if(!account)throw Error('ACTIVE_ADMIN_REQUIRED');
 const accountId=String(account._id);await new RequireStaffPermissionUseCase(new MongoStaffAuthorizationRepository()).execute({accountId,permission:'iam.role.assign',scope:{type:'FACILITY',facilityId}});return accountId;}
async function plan(facilityId:string,staffId:string,accountId:string,session?:ClientSession){const roles=[];for(const code of ['RECEPTIONIST','MANAGER'] as const){const rows=await database().collection('roles').find({facilityId:O(facilityId),roleCode:code},{...(session?{session}:{})}).limit(2).toArray();const r=rows[0];
 if(rows.length!==1||!r||r.status!=='ACTIVE'||r.systemRole!==false||!validVersion(r.version)||!Array.isArray(r.permissionsCode)||!r.permissionsCode.every(isPermissionCode)||new Set(r.permissionsCode).size!==r.permissionsCode.length)throw Error('ROLE_NOT_READY_'+code);
 const before=r.permissionsCode as string[];
 // No removals, no role assignment changes, no new rights outside the reviewed allowlist.
 if(!additions[code].every(p=>(DEFAULT_ROLE_PERMISSIONS[code] as readonly string[]).includes(p)))throw Error('ROLE_POLICY_MISMATCH');
 roles.push({roleCode:code,roleId:String(r._id),version:r.version,before,after:additivePermissions(before,additions[code])});}
 return {kind:'PATIENT_PROFILE_RBAC_V1',facilityId,staffId,accountId,roles};}
async function main(){const [mode,f,staff,hash]=process.argv.slice(2);if(!['plan','apply'].includes(mode??'')||!validId(f)||!validId(staff)||(mode==='plan'?process.argv.length!==5:process.argv.length!==6||!hash||! /^[a-f0-9]{64}$/.test(hash)))throw Error('USAGE plan FACILITY_ID ADMIN_STAFF_ID | apply FACILITY_ID ADMIN_STAFF_ID PLAN_HASH');
 const uri=process.env.MONGODB_URI;if(!uri)throw Error('MONGODB_URI_REQUIRED');const u=new URL(uri);if(u.protocol!=='mongodb:'||!['localhost','127.0.0.1','[::1]'].includes(u.hostname)||u.pathname!=='/shms_identity_patient')throw Error('LOCAL_S1_DATABASE_ONLY');
 await mongoose.connect(uri,{serverSelectionTimeoutMS:5000,autoIndex:false,autoCreate:false});database();const accountId=await actor(f,staff);const p=await plan(f,staff,accountId);const token=digest(p);console.log(JSON.stringify({plan:p,planHash:token},null,2));if(mode==='plan'){console.log('PATIENT_PROFILE_RBAC_PLAN_OK');return;}
 if(hash!==token)throw Error('PLAN_CHANGED_RUN_PLAN_AGAIN');
 await mongoose.connection.transaction(async session=>{
  const staffRow=await database().collection('staff').findOne({_id:O(staff),facilityId:O(f),userAccountId:O(accountId),jobType:'ADMIN',status:'ACTIVE'},{session});if(!staffRow)throw Error('ACTIVE_ADMIN_REQUIRED');
  await acquireStaffCreateAuthority({actorAccountId:O(accountId),actorStaffId:O(staff),facilityId:O(f)},session,'iam.role.assign');
  const current=await plan(f,staff,accountId,session);if(digest(current)!==token)throw Error('PLAN_CHANGED_RUN_PLAN_AGAIN');
  for(const r of current.roles){if(r.before.length===r.after.length)continue;const now=new Date();const result=await database().collection('roles').updateOne({_id:O(r.roleId),facilityId:O(f),roleCode:r.roleCode,status:'ACTIVE',systemRole:false,version:r.version},{$set:{permissionsCode:r.after,updatedAt:now},$inc:{version:1}},{session});if(result.modifiedCount!==1)throw Error('ROLE_VERSION_CONFLICT');
   await database().collection('audit_events').insertOne({_id:new Types.ObjectId(),facilityId:O(f),actorId:O(accountId),actorRoleSnapshot:'ADMIN',action:'IAM_PATIENT_PROFILE_PERMISSIONS_ADDED',targetType:'ROLE',targetId:r.roleId,outcome:'SUCCESS',reason:'Explicit patient profile RBAC migration',correlationId:randomUUID(),occurredAt:now,createdAt:now,metadata:{actorStaffId:staff,roleCode:r.roleCode,before:r.before,after:r.after}},{session});}
 },{readPreference:'primary',readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000});console.log('PATIENT_PROFILE_RBAC_APPLY_SUCCESS');}
main().catch(e=>{console.error('PATIENT_PROFILE_RBAC_FAILED',e instanceof Error&&/^[A-Z_]+(?:_[A-Z]+)*$/.test(e.message)?e.message:'Kiểm tra đối tượng ADMIN, database, transaction hoặc tham số.');process.exitCode=1;}).finally(()=>mongoose.disconnect());
