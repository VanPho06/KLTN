import { Types, type ClientSession } from 'mongoose';
import { StaffModel } from '../models/staff.model.js';
import { UserAccount as UserAccountModel } from '../models/user-account.model.js';
import { acquireStaffCreateAuthority } from './acquire-staff-create-authority.js';
import { PermissionDeniedError } from '../../../../application/errors/permission-denied.error.js';
import { canChangeAssignment, type StaffAssignment } from '../../../../application/validation/staff-assignment.js';
import { StaffProfileError,type StaffProfileRepository,type ProfileActor,type ProfilePatch } from '../../../../application/usecases/manage-staff-profile.use-case.js';
type StoredProfile={_id:Types.ObjectId;facilityId:Types.ObjectId;userAccountId:Types.ObjectId;staffCode:string;fullName:string;jobType:string;departmentId:Types.ObjectId|null;specialtyIds:Types.ObjectId[];licenseNo:string|null;version:number;status:string;normalizedName:string;updatedAt:Date};
const O=(id:string)=>new Types.ObjectId(id);
function db(){const value=StaffModel.db.db;if(!value||value.databaseName!=='shms_identity_patient')throw new Error('S1 database unavailable');return value;}
const projection={_id:1,facilityId:1,userAccountId:1,staffCode:1,fullName:1,jobType:1,departmentId:1,specialtyIds:1,licenseNo:1,version:1,status:1};
function assignment(r:StoredProfile):StaffAssignment {return {departmentId:r.departmentId?.toHexString()??null,specialtyIds:(r.specialtyIds??[]).map(v=>v.toHexString()).sort(),licenseNo:r.licenseNo??null};}
function view(r:StoredProfile){if(!Number.isSafeInteger(r.version)||r.version<0)throw new Error('Invalid staff version');return {staffId:r._id.toHexString(),staffCode:r.staffCode,fullName:r.fullName,jobType:r.jobType,staffStatus:r.status,version:r.version,...assignment(r)};}
async function read(facilityId:string,staffId:string,session?:ClientSession){
 const options=session?{session}:{};
 const r=await db().collection<StoredProfile>('staff').findOne({_id:O(staffId),facilityId:O(facilityId)},{...options,projection,maxTimeMS:3000});
 if(!r||!(r.userAccountId instanceof Types.ObjectId)||!await db().collection(UserAccountModel.collection.name).findOne({_id:r.userAccountId,staffId:r._id,accountType:'STAFF'},{...options,projection:{_id:1},maxTimeMS:3000}))throw new StaffProfileError(404,'STAFF_NOT_FOUND','Không tìm thấy hồ sơ nhân viên trong cơ sở');
 return r;
}
export class MongoStaffProfileRepository implements StaffProfileRepository {
 async read(facilityId:string,staffId:string){return view(await read(facilityId,staffId));}
 async update(actor:ProfileActor,staffId:string,input:ProfilePatch,jobType:string){
 const {fullName,reason}=input;
 const next:StaffAssignment={departmentId:input.departmentId,specialtyIds:input.specialtyIds,licenseNo:input.licenseNo};
 return StaffModel.db.transaction(async session=>{
   const facilityId=O(actor.facilityId),actorAccountId=O(actor.accountId);
   const actorStaff=await db().collection<StoredProfile>('staff').findOne({facilityId,userAccountId:actorAccountId,status:'ACTIVE'},{session,projection:{_id:1}});
   if(!actorStaff)throw new PermissionDeniedError();
   const authority=await acquireStaffCreateAuthority({actorAccountId,actorStaffId:actorStaff._id,facilityId},session);
   const before=await read(actor.facilityId,staffId,session);
   if(before.userAccountId.equals(actorAccountId))throw new StaffProfileError(409,'SELF_PROFILE_UPDATE_BLOCKED','Cần người quản lý khác cập nhật hồ sơ của chính bạn');
   if(before.version!==input.expectedVersion||before.jobType!==jobType)throw new StaffProfileError(409,'VERSION_CONFLICT','Hồ sơ đã thay đổi. Tải lại trước khi lưu.');
   if(!canChangeAssignment(before.jobType,assignment(before),next))throw new StaffProfileError(409,'STAFF_ASSIGNMENT_REMOVAL_BLOCKED','Không thể bỏ phân công chuyên môn hiện tại');
   if(before.fullName===fullName&&JSON.stringify(assignment(before))===JSON.stringify(next))return view(before);
   const normalizedName=fullName.normalize('NFD').replace(/\p{M}/gu,'').replace(/[đĐ]/g,'d').toLowerCase().replace(/\s+/gu,' ').trim();
   const now=new Date();
   const updated=await db().collection<StoredProfile>('staff').findOneAndUpdate({_id:before._id,facilityId,version:input.expectedVersion},{$set:{fullName,normalizedName,departmentId:next.departmentId?O(next.departmentId):null,specialtyIds:next.specialtyIds.map(O),licenseNo:next.licenseNo,updatedAt:now},$inc:{version:1}},{session,returnDocument:'after',includeResultMetadata:false});
   if(!updated)throw new StaffProfileError(409,'VERSION_CONFLICT','Hồ sơ đã thay đổi');
   await db().collection('audit_events').insertOne({_id:new Types.ObjectId(),facilityId,actorId:actorAccountId,actorRoleSnapshot:authority.roleCode,action:'IAM_STAFF_PROFILE_UPDATED',targetType:'STAFF',targetId:staffId,outcome:'SUCCESS',reason,correlationId:actor.correlationId,occurredAt:now,createdAt:now,metadata:{actorStaffId:actorStaff._id.toHexString(),beforeVersion:before.version,afterVersion:updated.version,beforeDepartmentId:assignment(before).departmentId,afterDepartmentId:next.departmentId,beforeSpecialtyIds:assignment(before).specialtyIds,afterSpecialtyIds:next.specialtyIds}},{session});
   return view(updated);
 },{readPreference:'primary',readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000});
}
}
