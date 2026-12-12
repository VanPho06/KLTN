import { Types, type ClientSession } from 'mongoose';
import { randomUUID } from 'node:crypto';
import { StaffModel } from '../models/staff.model.js';
import { RoleAssignmentModel } from '../models/role-assignment.model.js';
import { acquireStaffCreateAuthority } from './acquire-staff-create-authority.js';
import { PermissionDeniedError } from '../../../../application/errors/permission-denied.error.js';
import { DEFAULT_ROLE_PERMISSIONS, ROLE_JOB, MANAGER_BASE, defaultRoleScope, type DefaultRoleCode } from '../../../../domain/authorization/default-role-permissions.js';
import { isPermissionCode } from '../../../../domain/authorization/permission-registry.js';
import { grantAllowsPermission } from '../../../../domain/authorization/staff-permission-policy.js';
import { activeGrant, editableRole, eligibleRole, permissionSubset, protectedRole, targetMayChange, validScope, validVersion } from '../../../../domain/authorization/admin-role-assignment.policy.js';
import { verifyStaffCatalog } from '../../../staff-catalog-directory.js';
type OID=Types.ObjectId;
type Staff={_id:OID;facilityId:OID;userAccountId:OID;jobType:string;status:string;departmentId:OID|null;version:number};
type Account={_id:OID;staffId:OID;accountType:string;status:string;version:number};
type Role={_id:OID;facilityId:OID|null;roleCode:string;name:string;status:string;systemRole:boolean;permissionsCode:string[];version:number;updatedAt:Date};
type Assignment={_id:OID;facilityId:OID;accountId:OID;roleId:OID;scope:{type:'FACILITY'|'DEPARTMENT';departmentId:OID|null};status:string;effectiveFrom:Date;effectiveTo:Date|null;revokedAt:Date|null;revokedBy:OID|null;assignedBy:OID;version:number;updatedAt:Date};
export type Actor={accountId:string;staffId:string;facilityId:string};
export type GrantInput={roleId:string;departmentId:string|null;expectedRoleVersion:number;reason:string};
export type RevokeInput={expectedVersion:number;reason:string};
export type RolePermissionInput={expectedVersion:number;permissions:string[];reason:string};
export class AdminRoleError extends Error {constructor(public readonly status:number,public readonly code:string,message:string){super(message);this.name='AdminRoleError';}}
const fail=(code:string,message:string,status=409):never=>{throw new AdminRoleError(status,code,message);};
const O=(x:string)=>new Types.ObjectId(x),hex=(x:unknown)=>x instanceof Types.ObjectId?x.toHexString():null;
const tx={readPreference:'primary',readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000} as const;
function db(){const d=StaffModel.db.db;if(!d||d.databaseName!=='shms_identity_patient')throw Error('IAM_DATABASE_UNAVAILABLE');return d;}
const opts=(session?:ClientSession)=>session?{session,maxTimeMS:4000}:{maxTimeMS:4000};
const known=(x:string):x is DefaultRoleCode=>Object.hasOwn(DEFAULT_ROLE_PERMISSIONS,x);
const roleOk=(r:Role,job:string)=>known(r.roleCode)&&eligibleRole(r,job,ROLE_JOB[r.roleCode],DEFAULT_ROLE_PERMISSIONS[r.roleCode]);
function version(v:unknown){if(!validVersion(v))return fail('VERSION_INVALID','Phiên bản dữ liệu không hợp lệ; cần đối soát.');return v;}
function date(v:unknown){return v instanceof Date&&Number.isFinite(+v)?v.toISOString():null;}
async function target(actor:Actor,staffId:string,session?:ClientSession){
 const facilityId=O(actor.facilityId),s=await db().collection<Staff>('staff').findOne({_id:O(staffId),facilityId},opts(session));
 if(!s||!hex(s.userAccountId))return fail('STAFF_NOT_FOUND','Không tìm thấy nhân viên trong cơ sở.',404);
 const a=await db().collection<Account>('user_accounts').findOne({_id:s.userAccountId,staffId:s._id,accountType:'STAFF'},opts(session));
 if(!a)return fail('STAFF_NOT_FOUND','Không tìm thấy tài khoản nhân viên trong cơ sở.',404);
 return {s,a,facilityId};
}
async function activeAssignments(facilityId:OID,accountId:OID,session?:ClientSession){
 const rows=await db().collection<Assignment>('role_assignments').find({facilityId,accountId,status:'ACTIVE'},opts(session)).sort({_id:1}).limit(101).toArray();
 if(rows.length>100)return fail('ASSIGNMENT_LIMIT','Quá nhiều vai trò; cần đối soát.',503);return rows;
}
async function roles(facilityId:OID,session?:ClientSession){
 const rows=await db().collection<Role>('roles').find({$or:[{facilityId},{facilityId:{$type:'null'}}]},opts(session)).sort({roleCode:1,_id:1}).limit(501).toArray();
 if(rows.length>500)return fail('ROLE_LIMIT','Quá nhiều vai trò; cần đối soát.',503);return rows;
}
function canEdit(actor:Actor,s:Staff,a:Account){return targetMayChange(actor.accountId,a._id.toHexString(),s.jobType,s.status,a.status);}
function effective(row:Assignment,role:Role|undefined,facilityId:OID,now:Date){
 return !!role&&role.status==='ACTIVE'&&activeGrant(row,now)&&(hex(role.facilityId)===hex(facilityId)||role.facilityId===null)&&((row.scope?.type==='FACILITY'&&row.scope.departmentId===null)||(row.scope?.type==='DEPARTMENT'&&hex(row.scope.departmentId)!==null));
}
function baseGrant(code:DefaultRoleCode,all:Assignment[],catalog:Role[],facilityId:OID,job:string,now:Date){
 const base=MANAGER_BASE[code];if(!base)return undefined;
 const r=catalog.find(x=>x.roleCode===base&&hex(x.facilityId)===hex(facilityId)&&roleOk(x,job));
 if(!r)return null;
 const g=all.find(x=>x.roleId.equals(r._id)&&x.scope?.type==='FACILITY'&&x.scope.departmentId===null&&effective(x,r,facilityId,now));return g?{r,g}:null;
}
async function assertUniqueIndex(){
 const indexes=await db().collection('role_assignments').listIndexes().toArray();
 const expected={facilityId:1,accountId:1,roleId:1,'scope.type':1,'scope.departmentId':1};
 if(!indexes.some(i=>i.unique===true&&JSON.stringify(i.key)===JSON.stringify(expected)&&JSON.stringify(i.partialFilterExpression)==='{"status":"ACTIVE"}'&&!i.sparse&&(!i.collation||i.collation.locale==='simple')))return fail('RBAC_INDEX_REQUIRED','Thiếu unique index gán vai trò ACTIVE.',503);
}
async function authority(actor:Actor,permission:'iam.role.assign'|'iam.role.revoke'|'iam.role.manage',session:ClientSession){
 const s=await db().collection<Staff>('staff').findOne({_id:O(actor.staffId),facilityId:O(actor.facilityId),userAccountId:O(actor.accountId),status:'ACTIVE',jobType:'ADMIN'},opts(session));
 if(!s)throw new PermissionDeniedError();
 return acquireStaffCreateAuthority({actorAccountId:O(actor.accountId),actorStaffId:s._id,facilityId:s.facilityId},session,permission);
}
async function guardTarget(t:Awaited<ReturnType<typeof target>>,actor:Actor,session:ClientSession){
 if(!canEdit(actor,t.s,t.a))return fail('TARGET_PROTECTED','Không thể sửa quyền của chính mình, ADMIN, MANAGER hoặc tài khoản chưa hoạt động.',403);
 // Serialize grant/revoke for a target, and contend with staff/account updates.
 const a=await db().collection<Account>('user_accounts').updateOne({_id:t.a._id,staffId:t.s._id,accountType:'STAFF',status:'ACTIVE',version:version(t.a.version)},{$inc:{version:1}},{session});
 const s=await db().collection<Staff>('staff').updateOne({_id:t.s._id,facilityId:t.facilityId,userAccountId:t.a._id,status:'ACTIVE',jobType:t.s.jobType,version:version(t.s.version)},{$inc:{version:1}},{session});
 if(a.modifiedCount!==1||s.modifiedCount!==1)return fail('VERSION_CONFLICT','Tài khoản đã thay đổi. Tải lại trước khi thao tác.');
}
async function guardRole(r:Role,facilityId:OID,session:ClientSession){
 const w=await db().collection<Role>('roles').updateOne({_id:r._id,facilityId,version:version(r.version),roleCode:r.roleCode},{$inc:{version:1}},{session});
 if(w.modifiedCount!==1)return fail('VERSION_CONFLICT','Vai trò đã thay đổi. Tải lại trước khi thao tác.');
}
async function audit(actor:Actor,roleCode:string,action:string,assignmentId:OID,reason:string,metadata:object,session:ClientSession){
 const now=new Date();await db().collection('audit_events').insertOne({_id:new Types.ObjectId(),facilityId:O(actor.facilityId),actorId:O(actor.accountId),actorRoleSnapshot:roleCode,action,targetType:'ROLE_ASSIGNMENT',targetId:assignmentId.toHexString(),outcome:'SUCCESS',reason,correlationId:randomUUID(),occurredAt:now,createdAt:now,metadata:{actorStaffId:actor.staffId,...metadata}},{session});
}
// All live assignment bindings are checked before expanding a role. No cross-facility role mutations.
async function verifyRoleBindings(role:Role,code:DefaultRoleCode,facilityId:OID,session:ClientSession){
 const rows=await db().collection<Assignment>('role_assignments').find({roleId:role._id,status:'ACTIVE'},opts(session)).limit(1001).toArray();
 if(rows.length>1000)return fail('ROLE_ASSIGNMENT_LIMIT','Vai trò có quá nhiều tài khoản; cần đối soát quản trị ngoài màn hình.');
 const accountIds=[...new Set(rows.map(a=>hex(a.accountId)))];
 if(accountIds.some(x=>!x)||rows.some(a=>!a.facilityId.equals(facilityId)||!a.scope||a.scope.type!==defaultRoleScope(code)))return fail('ROLE_BINDINGS_INVALID','Có gán vai trò không khớp cơ sở hoặc phạm vi.');
 const ids=accountIds.map(x=>O(x!));
 const accounts=await db().collection<Account>('user_accounts').find({_id:{$in:ids},accountType:'STAFF'},opts(session)).toArray();
 const staffIds=accounts.map(a=>a.staffId);const staff=await db().collection<Staff>('staff').find({_id:{$in:staffIds},facilityId},opts(session)).toArray();
 const byAccount=new Map(accounts.map(a=>[a._id.toHexString(),a])),byStaff=new Map(staff.map(s=>[s._id.toHexString(),s]));
 for(const a of rows){const ac=byAccount.get(a.accountId.toHexString()),st=ac&&byStaff.get(ac.staffId.toHexString());if(!ac||!st||!st.userAccountId.equals(ac._id)||st.jobType!==ROLE_JOB[code]||!validScope(a.scope.type,hex(st.departmentId),hex(a.scope.departmentId)))return fail('ROLE_BINDINGS_INVALID','Vai trò đang có tài khoản không phù hợp chức danh hoặc khoa.');}
 return rows.length;
}
export class MongoAdminRoleAssignmentRepository {
 async rolePermissions(actor:Actor,roleId:string){
  return StaffModel.db.transaction(async session=>{
   const r=await db().collection<Role>('roles').findOne({_id:O(roleId),facilityId:O(actor.facilityId)},opts(session));
   if(!r)return fail('ROLE_NOT_FOUND','Không tìm thấy vai trò trong cơ sở.',404);
   const allowed=known(r.roleCode)?DEFAULT_ROLE_PERMISSIONS[r.roleCode]:undefined;
   const activeAssignmentCount=await db().collection<Assignment>('role_assignments').countDocuments({facilityId:O(actor.facilityId),roleId:r._id,status:'ACTIVE'},{session,maxTimeMS:4000});
   return {id:roleId,roleCode:r.roleCode,name:r.name,version:r.version,permissions:r.permissionsCode?.filter(isPermissionCode)??[],allowedPermissions:allowed?[...allowed]:[],editable:editableRole(r,allowed)&&validVersion(r.version),activeAssignmentCount};
  },tx);
 }
 async updateRolePermissions(actor:Actor,roleId:string,input:RolePermissionInput){
  return StaffModel.db.transaction(async session=>{
   const auth=await authority(actor,'iam.role.manage',session),facilityId=O(actor.facilityId);
   const r=await db().collection<Role>('roles').findOne({_id:O(roleId),facilityId},opts(session));
   if(!r)return fail('ROLE_NOT_FOUND','Không tìm thấy vai trò trong cơ sở.',404);
   if(!known(r.roleCode)||!editableRole(r,DEFAULT_ROLE_PERMISSIONS[r.roleCode])||!permissionSubset(input.permissions,DEFAULT_ROLE_PERMISSIONS[r.roleCode]))return fail('ROLE_NOT_APPROVED','Chỉ chỉnh quyền trong danh mục chuẩn; không chỉnh ADMIN, MANAGER hoặc vai trò hệ thống.',403);
   if(version(r.version)!==input.expectedVersion)return fail('VERSION_CONFLICT','Vai trò đã thay đổi. Tải lại trước khi lưu.');
   const before=[...r.permissionsCode].sort(),after=[...input.permissions].sort();
   if(JSON.stringify(before)===JSON.stringify(after))return {roleId,changed:false};
   const count=await verifyRoleBindings(r,r.roleCode,facilityId,session);
   const w=await db().collection<Role>('roles').updateOne({_id:r._id,facilityId,roleCode:r.roleCode,status:'ACTIVE',systemRole:false,version:input.expectedVersion},{$set:{permissionsCode:after},$currentDate:{updatedAt:true},$inc:{version:1}},{session});
   if(w.modifiedCount!==1)return fail('VERSION_CONFLICT','Vai trò đã thay đổi.');
   const now=new Date();await db().collection('audit_events').insertOne({_id:new Types.ObjectId(),facilityId,actorId:O(actor.accountId),actorRoleSnapshot:auth.roleCode,action:'IAM_ROLE_PERMISSIONS_UPDATED',targetType:'ROLE',targetId:roleId,outcome:'SUCCESS',reason:input.reason,correlationId:randomUUID(),occurredAt:now,createdAt:now,metadata:{actorStaffId:actor.staffId,roleCode:r.roleCode,before,after,activeAssignmentCount:count,beforeVersion:r.version}},{session});
   return {roleId,changed:true};
  },tx);
 }
 async read(actor:Actor,staffId:string){
  return StaffModel.db.transaction(async session=>{
   const t=await target(actor,staffId,session),now=new Date(),all=await activeAssignments(t.facilityId,t.a._id,session),catalog=await roles(t.facilityId,session);
   const history=await db().collection<Assignment>('role_assignments').find({facilityId:t.facilityId,accountId:t.a._id,status:{$ne:'ACTIVE'}},opts(session)).sort({revokedAt:-1,_id:-1}).limit(51).toArray();
   const editable=canEdit(actor,t.s,t.a),byId=new Map(catalog.map(r=>[r._id.toHexString(),r]));
   const codeFor=(a:Assignment)=>byId.get(a.roleId.toHexString());
   const view=(a:Assignment)=>{const r=codeFor(a),isEffective=t.a.status==='ACTIVE'&&t.s.status==='ACTIVE'&&effective(a,r,t.facilityId,now);return {id:a._id.toHexString(),roleId:a.roleId.toHexString(),roleCode:r?.roleCode??'UNKNOWN',name:r?.name??'Vai trò không xác minh được',status:a.status,effective:isEffective,scope:a.scope?.type??'UNKNOWN',departmentId:hex(a.scope?.departmentId),effectiveFrom:date(a.effectiveFrom),effectiveTo:date(a.effectiveTo),revokedAt:date(a.revokedAt),version:a.version,permissions:r?.permissionsCode?.filter(isPermissionCode)??[],revocable:editable&&a.status==='ACTIVE'&&!!r&&hex(r.facilityId)===hex(t.facilityId)&&known(r.roleCode)&&!protectedRole(r.roleCode)&&r.systemRole===false};};
   const scoped=new Map<string,Set<string>>();
   for(const a of all){const r=codeFor(a);if(!r||!effective(a,r,t.facilityId,now)||t.a.status!=='ACTIVE'||t.s.status!=='ACTIVE')continue;
    const scope=a.scope.type==='FACILITY'?{type:'FACILITY' as const,facilityId:actor.facilityId}:{type:'DEPARTMENT' as const,facilityId:actor.facilityId,departmentId:hex(a.scope.departmentId)!};
    const key=scope.type==='FACILITY'?'FACILITY':scope.departmentId;
    const set=scoped.get(key)??new Set<string>();for(const p of r.permissionsCode??[]){if(isPermissionCode(p)&&grantAllowsPermission({facilityId:actor.facilityId,assignmentStatus:a.status,scope:{type:a.scope.type,departmentId:hex(a.scope.departmentId)},effectiveFrom:a.effectiveFrom,effectiveTo:a.effectiveTo,revokedAt:a.revokedAt,revokedBy:hex(a.revokedBy),roleStatus:r.status,roleFacilityId:hex(r.facilityId),permissionsCode:r.permissionsCode},p,scope,now))set.add(p);}scoped.set(key,set);
   }
   const available=catalog.filter(r=>hex(r.facilityId)===hex(t.facilityId)&&known(r.roleCode)&&ROLE_JOB[r.roleCode]===t.s.jobType&&!protectedRole(r.roleCode)).map(r=>{
    const code=r.roleCode as DefaultRoleCode,scope=defaultRoleScope(code),departmentId=scope==='DEPARTMENT'?hex(t.s.departmentId):null;
    const existing=all.some(a=>a.roleId.equals(r._id)&&a.scope?.type===scope&&hex(a.scope.departmentId)===departmentId);
    const blocker=!editable?'TARGET_PROTECTED':!roleOk(r,t.s.jobType)||!validVersion(r.version)?'ROLE_NOT_APPROVED':!validScope(scope,hex(t.s.departmentId),departmentId)?'DEPARTMENT_REQUIRED':existing?'ALREADY_ASSIGNED':baseGrant(code,all,catalog,t.facilityId,t.s.jobType,now)===null?'BASE_ROLE_REQUIRED':null;
    return {id:r._id.toHexString(),roleCode:r.roleCode,name:r.name,version:r.version,scope,departmentId,permissions:r.permissionsCode?.filter(isPermissionCode)??[],blocker};
   });
   return {staffId,accountId:t.a._id.toHexString(),jobType:t.s.jobType,departmentId:hex(t.s.departmentId),accountStatus:t.a.status,editable,assignments:[...all,...history.slice(0,50)].map(view),historyTruncated:history.length>50,availableRoles:available,effectivePermissions:[...scoped].map(([scope,ps])=>({scope,permissions:[...ps].sort()})),checkedAt:now.toISOString()};
  },tx);
 }
 async grant(actor:Actor,staffId:string,input:GrantInput,authorizationHeader:string|undefined){
  await assertUniqueIndex();
  // Directory check is read-only and outside the transaction. The department is re-bound to the current target inside it.
  if(input.departmentId){try{await verifyStaffCatalog(actor.facilityId,authorizationHeader,{departmentId:input.departmentId,specialtyIds:[],licenseNo:null});}catch{return fail('DEPARTMENT_UNVERIFIED','Không xác minh được khoa hoạt động trong cơ sở.',409);}}
  return StaffModel.db.transaction(async session=>{
   const auth=await authority(actor,'iam.role.assign',session),t=await target(actor,staffId,session);await guardTarget(t,actor,session);
   const r=await db().collection<Role>('roles').findOne({_id:O(input.roleId),facilityId:t.facilityId},opts(session));
   if(!r||!known(r.roleCode)||!roleOk(r,t.s.jobType))return fail('ROLE_NOT_APPROVED','Vai trò không phù hợp chức danh hoặc vượt danh mục quyền được phép.',403);
   const scope=defaultRoleScope(r.roleCode);if(!validScope(scope,hex(t.s.departmentId),input.departmentId))return fail('SCOPE_MISMATCH','Phạm vi gán không phù hợp khoa của nhân viên.');
   const all=await activeAssignments(t.facilityId,t.a._id,session),now=new Date();
   const existing=all.find(a=>a.roleId.equals(r._id)&&a.scope?.type===scope&&hex(a.scope.departmentId)===input.departmentId);
   if(existing){if(!effective(existing,r,t.facilityId,now))return fail('ACTIVE_ASSIGNMENT_CONFLICT','Vai trò cũ không còn hiệu lực; thu hồi trước khi cấp lại.');return {assignmentId:existing._id.toHexString(),replayed:true};}
   if(version(r.version)!==input.expectedRoleVersion)return fail('VERSION_CONFLICT','Vai trò đã thay đổi. Tải lại trước khi cấp.');
   const catalog=await roles(t.facilityId,session),base=baseGrant(r.roleCode,all,catalog,t.facilityId,t.s.jobType,now);
   if(base===null)return fail('BASE_ROLE_REQUIRED','Cần cấp vai trò chuyên môn cơ bản trước.');
   if(base){await guardRole(base.r,t.facilityId,session);const g=await db().collection<Assignment>('role_assignments').updateOne({_id:base.g._id,facilityId:t.facilityId,accountId:t.a._id,status:'ACTIVE',version:version(base.g.version)},{$inc:{version:1}},{session});if(g.modifiedCount!==1)return fail('VERSION_CONFLICT','Vai trò cơ bản đã thay đổi.');}
   await guardRole(r,t.facilityId,session);
   const row=new RoleAssignmentModel({facilityId:t.facilityId,accountId:t.a._id,roleId:r._id,scope:{type:scope,departmentId:input.departmentId?O(input.departmentId):null},effectiveFrom:now,effectiveTo:null,assignedBy:O(actor.staffId),revokedAt:null,revokedBy:null,status:'ACTIVE'});await row.save({session});
   await audit(actor,auth.roleCode,'IAM_ROLE_ASSIGNED',row._id,input.reason,{staffId,accountId:t.a._id.toHexString(),roleId:r._id.toHexString(),roleCode:r.roleCode,scope,departmentId:input.departmentId},session);
   return {assignmentId:row._id.toHexString(),replayed:false};
  },tx);
 }
 async revoke(actor:Actor,staffId:string,assignmentId:string,input:RevokeInput){
  return StaffModel.db.transaction(async session=>{
   const auth=await authority(actor,'iam.role.revoke',session),t=await target(actor,staffId,session);await guardTarget(t,actor,session);
   const a=await db().collection<Assignment>('role_assignments').findOne({_id:O(assignmentId),facilityId:t.facilityId,accountId:t.a._id},opts(session));
   if(!a)return fail('ASSIGNMENT_NOT_FOUND','Không tìm thấy gán quyền của tài khoản.',404);
   const r=await db().collection<Role>('roles').findOne({_id:a.roleId,facilityId:t.facilityId},opts(session));
   if(!r||!known(r.roleCode)||protectedRole(r.roleCode)||r.systemRole!==false)return fail('ROLE_PROTECTED','Vai trò hệ thống, quản trị hoặc ngoài danh mục không thể thu hồi từ màn hình này.',403);
   if(a.status==='REVOKED')return {assignmentId,replayed:true};
   if(a.status!=='ACTIVE'||version(a.version)!==input.expectedVersion)return fail('VERSION_CONFLICT','Gán quyền đã thay đổi. Tải lại trước khi thu hồi.');
   const all=await activeAssignments(t.facilityId,t.a._id,session),catalog=await roles(t.facilityId,session),byId=new Map(catalog.map(x=>[x._id.toHexString(),x]));
   if(all.some(x=>{if(x._id.equals(a._id))return false;const c=byId.get(x.roleId.toHexString())?.roleCode;return !!c&&known(c)&&MANAGER_BASE[c]===r.roleCode;}))return fail('DEPENDENT_ROLE_ACTIVE','Cần thu hồi vai trò trưởng bộ phận trước khi thu hồi vai trò cơ bản.');
   await guardRole(r,t.facilityId,session);
   const now=new Date(),w=await db().collection<Assignment>('role_assignments').updateOne({_id:a._id,facilityId:t.facilityId,accountId:t.a._id,status:'ACTIVE',version:input.expectedVersion},{$set:{status:'REVOKED',revokedAt:now,revokedBy:O(actor.staffId)},$currentDate:{updatedAt:true},$inc:{version:1}},{session});
   if(w.modifiedCount!==1)return fail('VERSION_CONFLICT','Gán quyền đã thay đổi.');
   await audit(actor,auth.roleCode,'IAM_ROLE_REVOKED',a._id,input.reason,{staffId,accountId:t.a._id.toHexString(),roleId:r._id.toHexString(),roleCode:r.roleCode,beforeVersion:a.version,scope:a.scope.type,departmentId:hex(a.scope.departmentId)},session);
   return {assignmentId,replayed:false};
  },tx);
 }
}
