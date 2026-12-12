import { randomUUID } from 'node:crypto';
import { Types, type ClientSession } from 'mongoose';
import { UserAccount as UserAccountModel } from '../models/user-account.model.js';
import { StaffModel } from '../models/staff.model.js';
import { RefreshSessionModel } from '../models/refresh-session.model.js';
import { acquireStaffCreateAuthority } from './acquire-staff-create-authority.js';
import { PermissionDeniedError } from '../../../../application/errors/permission-denied.error.js';
import { generateTemporaryPassword, TEMPORARY_PASSWORD_TTL_MS, mayResetStaff, versionValid, temporaryUsable } from '../../../../domain/authorization/staff-password.policy.js';
import { BcryptPasswordHasher } from '../../../security/bcrypt-password-hasher.js';
import { BcryptPasswordVerifier } from '../../../security/bcrypt-password-verifier.js';
export class StaffPasswordError extends Error {constructor(readonly status:number,readonly code:string,message:string){super(message);}}
export type PasswordActor={accountId:string;staffId:string;facilityId:string};
type Staff={_id:Types.ObjectId;facilityId:Types.ObjectId;userAccountId:Types.ObjectId;jobType:string;status:string;version:number};
type Account={_id:Types.ObjectId;staffId:Types.ObjectId;accountType:string;status:string;tokenVersion:number;version:number;password:string;mustChangePassword?:boolean;temporaryPasswordExpiresAt?:Date|null;passwordResetAt?:Date|null;passwordChangedAt?:Date|null;lockedUntil?:Date|null};
const O=(x:string)=>new Types.ObjectId(x);
const tx={readPreference:'primary',readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000} as const;
function db(){const d=UserAccountModel.db.db;if(!d||d.databaseName!=='shms_identity_patient')throw Error('S1_DB_UNAVAILABLE');return d;}
function fail(code:string,message:string,status=409):never{throw new StaffPasswordError(status,code,message);}
const hash=new BcryptPasswordHasher(),verify=new BcryptPasswordVerifier();
async function target(actor:PasswordActor,id:string,session:ClientSession){
 const s=await db().collection<Staff>('staff').findOne({_id:O(id),facilityId:O(actor.facilityId)},{session});
 if(!s||!(s.userAccountId instanceof Types.ObjectId))return fail('STAFF_NOT_FOUND','Không tìm thấy nhân viên trong cơ sở',404);
 const a=await db().collection<Account>('user_accounts').findOne({_id:s.userAccountId,staffId:s._id,accountType:'STAFF'},{session});
 if(!a)return fail('STAFF_NOT_FOUND','Không tìm thấy tài khoản nhân viên',404);
 return {s,a};
}
async function eligible(actor:PasswordActor,s:Staff,a:Account,session:ClientSession,guard=false){
 if(!mayResetStaff(actor.accountId,a._id.toHexString(),s.jobType,s.status,a.status))return false;
 // Fail closed for legacy/custom privileged roles as well as ADMIN/MANAGER job types.
 const assignments=await db().collection('role_assignments').find({facilityId:s.facilityId,accountId:a._id,status:'ACTIVE'},{session,projection:{roleId:1}}).limit(101).toArray();
 if(assignments.length>100||assignments.some(x=>!(x.roleId instanceof Types.ObjectId)))return false;
 const ids=[...new Map(assignments.map(x=>[String(x.roleId),x.roleId])).values()];
 const roles=await db().collection('roles').find({_id:{$in:ids}},{session,projection:{roleCode:1,permissionsCode:1,facilityId:1,version:1}}).toArray();
 if(roles.length!==ids.length||roles.some(r=>!Array.isArray(r.permissionsCode)||['ADMIN','MANAGER'].includes(r.roleCode)||(r.facilityId!==null&&(!(r.facilityId instanceof Types.ObjectId)||!r.facilityId.equals(s.facilityId)))||r.permissionsCode.some((p:unknown)=>typeof p==='string'&&p.startsWith('iam.')&&!p.endsWith('.read'))))return false;
 if(guard)for(const r of roles){if(!versionValid(r.version))return false;const w=await db().collection('roles').updateOne({_id:r._id,version:r.version},{$inc:{version:1}},{session});if(w.modifiedCount!==1)return false;}
 return true;
}
async function audit(f:Types.ObjectId,actorId:Types.ObjectId,actorStaffId:Types.ObjectId,role:string,targetId:Types.ObjectId,action:string,reason:string,at:Date,session:ClientSession){
 await db().collection('audit_events').insertOne({_id:new Types.ObjectId(),facilityId:f,actorId,actorRoleSnapshot:role,action,targetType:'STAFF',targetId:targetId.toHexString(),outcome:'SUCCESS',reason,correlationId:randomUUID(),occurredAt:at,createdAt:at,metadata:{actorStaffId:actorStaffId.toHexString()}},{session});
}
async function revoke(accountId:Types.ObjectId,at:Date,session:ClientSession){
 await RefreshSessionModel.updateMany({accountId,revokedAt:null},{$set:{revokedAt:at,revokeReason:'PASSWORD_CHANGED'},$inc:{version:1}},{session}).exec();
}
export class MongoStaffPasswordRepository {
 async read(actor:PasswordActor,staffId:string){return UserAccountModel.db.transaction(async session=>{
  const {s,a}=await target(actor,staffId,session);
  const history=await db().collection('audit_events').find({facilityId:s.facilityId,targetType:'STAFF',targetId:staffId,action:{$in:['IAM_STAFF_PASSWORD_RESET','IAM_STAFF_PASSWORD_CHANGED']}},{session,projection:{action:1,occurredAt:1,actorId:1,reason:1}}).sort({occurredAt:-1,_id:-1}).limit(20).toArray();
  return {staffId,expectedTokenVersion:a.tokenVersion,editable:versionValid(a.tokenVersion)&&await eligible(actor,s,a,session),mustChangePassword:a.mustChangePassword===true,temporaryPasswordExpiresAt:a.temporaryPasswordExpiresAt??null,passwordResetAt:a.passwordResetAt??null,passwordChangedAt:a.passwordChangedAt??null,history:history.map(h=>({id:String(h._id),action:String(h.action),occurredAt:h.occurredAt,actorId:String(h.actorId),reason:String(h.reason??'')}))};
 },tx);}
 async reset(actor:PasswordActor,staffId:string,expectedTokenVersion:number,reason:string){
  // Generate and hash outside callback: transaction driver may retry.
  const temporaryPassword=generateTemporaryPassword(),password=await hash.hash(temporaryPassword);
  const result=await UserAccountModel.db.transaction(async session=>{
   const admin=await db().collection<Staff>('staff').findOne({_id:O(actor.staffId),facilityId:O(actor.facilityId),userAccountId:O(actor.accountId),jobType:'ADMIN',status:'ACTIVE'},{session});if(!admin)throw new PermissionDeniedError();
   const auth=await acquireStaffCreateAuthority({actorAccountId:O(actor.accountId),actorStaffId:admin._id,facilityId:admin.facilityId},session,'iam.staff.update');
   const {s,a}=await target(actor,staffId,session);
   if(!await eligible(actor,s,a,session,true))throw new PermissionDeniedError();
   if(!versionValid(a.tokenVersion)||!versionValid(a.version)||!versionValid(s.version)||a.tokenVersion!==expectedTokenVersion)return fail('VERSION_CONFLICT','Tài khoản đã thay đổi; tải lại trước khi đặt lại mật khẩu.');
   if(typeof a.password!=='string'||await verify.verify(temporaryPassword,a.password))return fail('RESET_RETRY_REQUIRED','Không thể tạo mật khẩu mới; tải lại và thử lại.');
   const now=new Date(),expiresAt=new Date(now.getTime()+TEMPORARY_PASSWORD_TTL_MS);
   // Serialize with role assignment, staff status and credential mutations.
   const staffWrite=await db().collection<Staff>('staff').updateOne({_id:s._id,facilityId:s.facilityId,userAccountId:a._id,status:'ACTIVE',jobType:s.jobType,version:s.version},{$inc:{version:1}},{session});
   if(staffWrite.modifiedCount!==1)return fail('VERSION_CONFLICT','Hồ sơ nhân viên đã thay đổi.');
   const w=await db().collection<Account>('user_accounts').updateOne({_id:a._id,staffId:s._id,accountType:'STAFF',status:'ACTIVE',tokenVersion:expectedTokenVersion,version:a.version},{$set:{password,mustChangePassword:true,temporaryPasswordExpiresAt:expiresAt,passwordResetAt:now,passwordResetBy:admin._id,updatedAt:now},$inc:{tokenVersion:1,version:1}},{session});
   if(w.modifiedCount!==1)return fail('VERSION_CONFLICT','Tài khoản đã thay đổi.');
   // Preserve status and timed login lock; reset never unlocks a locked account.
   await revoke(a._id,now,session);await audit(s.facilityId,O(actor.accountId),admin._id,auth.roleCode,s._id,'IAM_STAFF_PASSWORD_RESET',reason,now,session);
   return {staffId,expiresAt:expiresAt.toISOString(),mustChangePassword:true};
  },tx);
  return {...result,temporaryPassword};
 }
 async change(accountId:string,expectedTokenVersion:number,forced:boolean,currentPassword:string,newPassword:string){
  if(!versionValid(expectedTokenVersion))return fail('VERSION_CONFLICT','Thông tin xác thực đã thay đổi.');
  // Re-read hash bound to the successful password attempt. Do expensive bcrypt outside transaction.
  const prior=await db().collection<Account>('user_accounts').findOne({_id:O(accountId),accountType:'STAFF',status:'ACTIVE',tokenVersion:expectedTokenVersion});
  if(!prior||typeof prior.password!=='string'||(prior.mustChangePassword===true)!==forced||!temporaryUsable(forced,prior.temporaryPasswordExpiresAt??null,new Date())||!await verify.verify(currentPassword,prior.password))return fail('CREDENTIALS_CHANGED','Thông tin xác thực đã thay đổi hoặc hết hạn.',409);
  if(await verify.verify(newPassword,prior.password))return fail('PASSWORD_REUSED','Mật khẩu mới phải khác mật khẩu hiện tại.',400);
  const password=await hash.hash(newPassword);
  return UserAccountModel.db.transaction(async session=>{
   const a=await db().collection<Account>('user_accounts').findOne({_id:prior._id,accountType:'STAFF',status:'ACTIVE',tokenVersion:expectedTokenVersion,password:prior.password},{session});
   const now=new Date();
   if(!a||!versionValid(a.version)||!(a.staffId instanceof Types.ObjectId)||(a.mustChangePassword===true)!==forced||!temporaryUsable(forced,a.temporaryPasswordExpiresAt??null,now)||(a.lockedUntil instanceof Date&&a.lockedUntil>now))return fail('CREDENTIALS_CHANGED','Thông tin xác thực đã thay đổi hoặc hết hạn.');
   const s=await db().collection<Staff>('staff').findOne({_id:a.staffId,userAccountId:a._id,status:'ACTIVE'},{session});if(!s||!versionValid(s.version))throw new PermissionDeniedError();
   const g=await db().collection<Staff>('staff').updateOne({_id:s._id,userAccountId:a._id,status:'ACTIVE',version:s.version},{$inc:{version:1}},{session});if(g.modifiedCount!==1)return fail('VERSION_CONFLICT','Hồ sơ đã thay đổi.');
   const w=await db().collection<Account>('user_accounts').updateOne({_id:a._id,staffId:s._id,status:'ACTIVE',accountType:'STAFF',tokenVersion:expectedTokenVersion,password:prior.password,version:a.version,...(forced?{mustChangePassword:true,$expr:{$gt:['$temporaryPasswordExpiresAt','$$NOW']}}:{mustChangePassword:{$ne:true}})},{$set:{password,mustChangePassword:false,temporaryPasswordExpiresAt:null,passwordChangedAt:now,updatedAt:now},$inc:{tokenVersion:1,version:1}},{session});
   if(w.modifiedCount!==1)return fail('CREDENTIALS_CHANGED','Thông tin xác thực đã thay đổi hoặc hết hạn.');
   await revoke(a._id,now,session);await audit(s.facilityId,a._id,s._id,'SELF',s._id,'IAM_STAFF_PASSWORD_CHANGED',forced?'Đổi mật khẩu tạm thời':'Đổi mật khẩu cá nhân',now,session);
   return {changed:true,reloginRequired:true};
  },tx);
 }
}
