import { randomUUID } from 'node:crypto';
import { Types, type ClientSession } from 'mongoose';
import { UserAccount as UserAccountModel } from '../models/user-account.model.js';
import { RefreshSessionModel } from '../models/refresh-session.model.js';
import { acquireStaffCreateAuthority } from './acquire-staff-create-authority.js';
import { PermissionDeniedError } from '../../../../application/errors/permission-denied.error.js';
import { loginTransition, lockTargetAllowed, protectedRole, lockVersionValid, type LockAction } from '../../../../domain/authorization/staff-account-lock.policy.js';
export class AccountLockError extends Error {
  constructor(readonly status:number,readonly code:string,message:string){super(message);}
}
export type LockActor={accountId:string;staffId:string;facilityId:string};
type Staff={_id:Types.ObjectId;facilityId:Types.ObjectId;userAccountId:Types.ObjectId;jobType:string;status:string;version:number};
type Account={_id:Types.ObjectId;staffId:Types.ObjectId;accountType:string;status:string;tokenVersion:number;version:number;lockedUntil?:Date|null;mustChangePassword?:boolean};
const O=(id:string)=>new Types.ObjectId(id);
const tx={readPreference:'primary',readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000} as const;
const actions=['IAM_STAFF_ACCOUNT_LOCKED','IAM_STAFF_ACCOUNT_UNLOCKED'];
function db(){const d=UserAccountModel.db.db;if(!d||d.databaseName!=='shms_identity_patient')throw Error('S1_DB_UNAVAILABLE');return d;}
function fail(code:string,message:string,status=409):never{throw new AccountLockError(status,code,message);}
async function target(actor:LockActor,staffId:string,session:ClientSession){
  const s=await db().collection<Staff>('staff').findOne({_id:O(staffId),facilityId:O(actor.facilityId)},{session});
  if(!s||!(s.userAccountId instanceof Types.ObjectId))return fail('STAFF_NOT_FOUND','Không tìm thấy nhân viên trong cơ sở.',404);
  const a=await db().collection<Account>('user_accounts').findOne({_id:s.userAccountId,staffId:s._id,accountType:'STAFF'},{session,projection:{_id:1,staffId:1,accountType:1,status:1,version:1,tokenVersion:1,lockedUntil:1,mustChangePassword:1}});
  if(!a)return fail('STAFF_NOT_FOUND','Không tìm thấy tài khoản nhân viên.',404);
  return {s,a};
}
async function eligible(actor:LockActor,s:Staff,a:Account,session:ClientSession,guard=false){
  if(!lockTargetAllowed(actor.accountId,a._id.toHexString(),s.jobType,s.status))return false;
  if(!lockVersionValid(a.tokenVersion)||!lockVersionValid(a.version)||!lockVersionValid(s.version))return false;
  // Conservatively protect all active assignments, even future/expired assignments not yet reconciled.
  const grants=await db().collection('role_assignments').find({accountId:a._id,status:'ACTIVE'},{session,projection:{roleId:1,facilityId:1}}).limit(101).toArray();
  if(grants.length>100||grants.some(g=>!(g.roleId instanceof Types.ObjectId)||!(g.facilityId instanceof Types.ObjectId)||!g.facilityId.equals(s.facilityId)))return false;
  const ids=[...new Map(grants.map(g=>[String(g.roleId),g.roleId])).values()];
  const roles=await db().collection('roles').find({_id:{$in:ids}},{session,projection:{roleCode:1,permissionsCode:1,facilityId:1,version:1}}).toArray();
  if(roles.length!==ids.length||roles.some(r=>protectedRole(r.roleCode,r.permissionsCode)||(r.facilityId!==null&&(!(r.facilityId instanceof Types.ObjectId)||!r.facilityId.equals(s.facilityId)))||!lockVersionValid(r.version)))return false;
  // Serialize against role permission editing; never alter the permissions themselves.
  if(guard)for(const r of roles){const w=await db().collection('roles').updateOne({_id:r._id,version:r.version},{$inc:{version:1}},{session});if(w.modifiedCount!==1)return false;}
  return true;
}
export class MongoStaffAccountLockRepository {
  async read(actor:LockActor,staffId:string){return UserAccountModel.db.transaction(async session=>{
    const {s,a}=await target(actor,staffId,session);
    const editable=await eligible(actor,s,a,session);
    const history=await db().collection('audit_events').find({facilityId:s.facilityId,targetType:'STAFF',targetId:staffId,action:{$in:actions}},{session,projection:{action:1,occurredAt:1,actorId:1,reason:1,metadata:1}}).sort({occurredAt:-1,_id:-1}).limit(20).toArray();
    return {staffId,accountStatus:a.status,expectedTokenVersion:a.tokenVersion,lockedUntil:a.lockedUntil??null,mustChangePassword:a.mustChangePassword===true,canLock:editable&&loginTransition(a.status,'LOCK')!==null,canUnlock:editable&&loginTransition(a.status,'UNLOCK')!==null,history:history.map(h=>({id:String(h._id),action:String(h.action),occurredAt:h.occurredAt,actorId:String(h.actorId),reason:String(h.reason??'')}))};
  },tx);}
  async change(actor:LockActor,staffId:string,action:LockAction,expectedTokenVersion:number,reason:string){
    return UserAccountModel.db.transaction(async session=>{
      const admin=await db().collection<Staff>('staff').findOne({_id:O(actor.staffId),facilityId:O(actor.facilityId),userAccountId:O(actor.accountId),status:'ACTIVE',jobType:'ADMIN'},{session});
      if(!admin)throw new PermissionDeniedError();
      const auth=await acquireStaffCreateAuthority({actorAccountId:O(actor.accountId),actorStaffId:admin._id,facilityId:admin.facilityId},session,action==='LOCK'?'iam.staff.lock':'iam.staff.unlock');
      const {s,a}=await target(actor,staffId,session);
      if(!await eligible(actor,s,a,session,true))throw new PermissionDeniedError();
      if(a.tokenVersion!==expectedTokenVersion)return fail('VERSION_CONFLICT','Tài khoản đã thay đổi. Hãy tải lại trạng thái.');
      const next=loginTransition(a.status,action);
      if(next===null)return fail('INVALID_ACCOUNT_TRANSITION','Trạng thái tài khoản không cho phép thao tác này.');
      // Touch staff version only, to serialize with changes to job, staff status or role assignments.
      const staffWrite=await db().collection<Staff>('staff').updateOne({_id:s._id,facilityId:s.facilityId,userAccountId:a._id,jobType:s.jobType,status:s.status,version:s.version},{$inc:{version:1}},{session});
      if(staffWrite.modifiedCount!==1)return fail('VERSION_CONFLICT','Hồ sơ nhân viên đã thay đổi.');
      const now=new Date();
      // Do not modify password, mustChangePassword, temporary expiry, lockedUntil, failedLoginCount or roles.
      const w=await db().collection<Account>('user_accounts').updateOne({_id:a._id,staffId:s._id,accountType:'STAFF',status:a.status,tokenVersion:expectedTokenVersion,version:a.version},{$set:{status:next,updatedAt:now},$inc:{tokenVersion:1,version:1}},{session});
      if(w.modifiedCount!==1)return fail('VERSION_CONFLICT','Tài khoản đã thay đổi.');
      // Also revoke on unlock as defense in depth for legacy manually-locked accounts.
      const revoked=await RefreshSessionModel.updateMany({accountId:a._id,revokedAt:null},{$set:{revokedAt:now,revokeReason:action==='LOCK'?'ADMIN_ACCOUNT_LOCKED':'ADMIN_ACCOUNT_UNLOCKED'},$inc:{version:1}},{session}).exec();
      await db().collection('audit_events').insertOne({_id:new Types.ObjectId(),facilityId:s.facilityId,actorId:O(actor.accountId),actorRoleSnapshot:auth.roleCode,action:action==='LOCK'?actions[0]:actions[1],targetType:'STAFF',targetId:staffId,outcome:'SUCCESS',reason,correlationId:randomUUID(),occurredAt:now,createdAt:now,metadata:{actorStaffId:actor.staffId,accountId:a._id.toHexString(),beforeStatus:a.status,afterStatus:next,revokedSessions:revoked.modifiedCount}},{session});
      return {staffId,accountStatus:next,expectedTokenVersion:expectedTokenVersion+1,revokedSessions:revoked.modifiedCount};
    },tx);
  }
}
