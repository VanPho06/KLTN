import { canChangeAssignment,parseStaffAssignment,type StaffAssignment } from '../validation/staff-assignment.js';
export class StaffProfileError extends Error { constructor(public readonly status:number,public readonly code:string,message:string){super(message);} }
export interface StaffProfileView extends StaffAssignment {staffId:string;staffCode:string;fullName:string;jobType:string;staffStatus:string;version:number}
export interface ProfilePatch extends StaffAssignment {expectedVersion:number;fullName:string;reason:string}
export interface ProfileActor {accountId:string;facilityId:string;authorizationHeader:string|undefined;correlationId:string}
export interface StaffProfileRepository {read(facilityId:string,staffId:string):Promise<StaffProfileView>;update(actor:ProfileActor,staffId:string,input:ProfilePatch,jobType:string):Promise<StaffProfileView>}
export class ManageStaffProfileUseCase {
 constructor(private readonly repository:StaffProfileRepository,private readonly verifyCatalog:(facilityId:string,header:string|undefined,assignment:StaffAssignment)=>Promise<void>){}
 read(facilityId:string,staffId:string){return this.repository.read(facilityId,staffId);}
 async update(actor:ProfileActor,staffId:string,input:ProfilePatch){
   const current=await this.repository.read(actor.facilityId,staffId);
   if(current.version!==input.expectedVersion)throw new StaffProfileError(409,'VERSION_CONFLICT','Hồ sơ đã thay đổi. Tải lại trước khi lưu.');
   const fullName=input.fullName.normalize('NFC').trim().replace(/\s+/gu,' '),reason=input.reason.trim();
   if(!fullName||fullName.length>200||!reason||reason.length>500||/[\u0000-\u001f\u007f]/u.test(input.fullName+input.reason))throw new StaffProfileError(400,'INVALID_PROFILE','Họ tên hoặc lý do không hợp lệ');
   const next=parseStaffAssignment(current.jobType,input);
   if(!canChangeAssignment(current.jobType,current,next))throw new StaffProfileError(409,'STAFF_ASSIGNMENT_REMOVAL_BLOCKED','Chưa hỗ trợ bỏ chuyên khoa hoặc chuyển khoa chuyên môn vì có thể ảnh hưởng lịch khám. Chỉ bổ sung phân công.');
   await this.verifyCatalog(actor.facilityId,actor.authorizationHeader,next);
   return this.repository.update(actor,staffId,{...next,fullName,reason,expectedVersion:input.expectedVersion},current.jobType);
 }
}
