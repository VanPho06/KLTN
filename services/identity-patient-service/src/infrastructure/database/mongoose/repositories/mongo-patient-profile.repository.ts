import {randomUUID} from 'node:crypto';
import {Types,type ClientSession,type mongo} from 'mongoose';
import {Patient} from '../models/patient.model.js';
import {StaffModel} from '../models/staff.model.js';
import {PermissionDeniedError} from '../../../../application/errors/permission-denied.error.js';
import {acquireStaffCreateAuthority} from './acquire-staff-create-authority.js';
import {BookingPatientError,reviewFor,type Actor,type Confirmation} from './mongo-booking-patient-registration.repository.js';
import {normalizePatientName,parseBookingPatientSearch} from '../../../../application/usecases/booking-patient-search-query.js';
import {buildReview,confirmationAllowed,type Registration} from '../../../../domain/patient/booking-patient-registration.policy.js';
import {bindReview,extraContacts,planProfile,primaryFields,validVersion,type Contact,type Address,type ProfileData} from '../../../../domain/patient/patient-profile.policy.js';
const O=(id:string)=>new Types.ObjectId(id);
const tx={readPreference:'primary',readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000} as const;
const db=()=>{const d=Patient.db.db;if(!d||d.databaseName!=='shms_identity_patient')throw Error('S1_DB_UNAVAILABLE');return d;};
const missing=()=>new BookingPatientError(404,'PATIENT_NOT_FOUND','Không tìm thấy hồ sơ bệnh nhân trong cơ sở.');
const conflict=()=>new BookingPatientError(409,'PATIENT_VERSION_CONFLICT','Hồ sơ đã được cập nhật. Tải lại dữ liệu và đối chiếu trước khi lưu.');
const options=(session?:ClientSession)=>({maxTimeMS:5000,...(session?{session}:{})});
function dateOnly(v:unknown):string|null{return v instanceof Date&&Number.isFinite(+v)?v.toISOString().slice(0,10):null;}
function iso(v:unknown):string|null{return v instanceof Date&&Number.isFinite(+v)?v.toISOString():null;}
function dataOf(row:mongo.Document):ProfileData{
 const birth=dateOnly(row.dateOfBirth);
 if(typeof row.fullName!=='string'||!birth||!['MALE','FEMALE','OTHER','UNKNOWN'].includes(row.sex))throw new BookingPatientError(409,'PATIENT_LEGACY_DATA','Hồ sơ có dữ liệu cũ không hợp lệ. Liên hệ quản trị viên để đối soát.');
 const cs=row.contacts??[],as=row.addresses??null;
 if(!Array.isArray(cs)||cs.some(c=>!c||!['PHONE','EMAIL','OTHER'].includes(c.type)||typeof c.value!=='string'||typeof c.normalizedValue!=='string')||(as!==null&&(!Array.isArray(as)||as.some(a=>!a||typeof a!=='object'||Array.isArray(a)))))throw new BookingPatientError(409,'PATIENT_LEGACY_DATA','Thông tin liên hệ hoặc địa chỉ cũ không hợp lệ; cần đối soát.');
 return {fullName:row.fullName,dateOfBirth:birth,sex:row.sex,contacts:cs as Contact[],addresses:as as Address[]|null};
}
function summary(row:mongo.Document){
 const phone=Array.isArray(row.contacts)?row.contacts.find(c=>c?.type==='PHONE'&&c.isPrimary)||row.contacts.find(c=>c?.type==='PHONE'):null;
 const digits=typeof phone?.value==='string'?phone.value.replace(/\D/g,''):'';
 return {patientId:String(row._id),patientCode:String(row.patientCode),fullName:String(row.fullName),dateOfBirth:dateOnly(row.dateOfBirth),sex:String(row.sex),status:String(row.status),version:Number(row.version),phoneHint:digits.length>=4?'•••• '+digits.slice(-4):null,createdAt:iso(row.createdAt),updatedAt:iso(row.updatedAt)};
}
async function find(actor:Actor,id:string,session?:ClientSession){const row=await db().collection('patients').findOne({_id:O(id),facilityId:O(actor.facilityId)},options(session));if(!row)throw missing();return row;}
async function linked(row:mongo.Document,session?:ClientSession){return db().collection('user_accounts').find({accountType:'PATIENT',patientId:row._id},{...options(session),projection:{_id:1,phone:1,email:1}}).limit(11).toArray();}
function requireEditable(row:mongo.Document,version:number){if(row.status!=='ACTIVE'||row.mergedIntoId!=null)throw new BookingPatientError(409,'PATIENT_NOT_EDITABLE','Chỉ cập nhật hồ sơ đang hoạt động và chưa hợp nhất.');if(!validVersion(row.version)||row.version!==version)throw conflict();}
async function prepare(actor:Actor,row:mongo.Document,p:Registration,version:number,session?:ClientSession){
 requireEditable(row,version);
 const current=dataOf(row),plan=planProfile(current,p);
 if(plan.contactLimit)throw new BookingPatientError(400,'PATIENT_CONTACT_LIMIT','Hồ sơ không được vượt quá 10 thông tin liên hệ.');
 let review=buildReview(p,[],false);
 if(plan.identityChanged){const accounts=await linked(row,session);if(accounts.length>10)throw new BookingPatientError(409,'PATIENT_LEGACY_DATA','Có quá nhiều tài khoản liên kết; cần đối soát.');review=await reviewFor(O(actor.facilityId),p,session,O(String(row._id)),extraContacts(plan.contacts,accounts.map(a=>({phone:a.phone,email:a.email}))));}
 return {plan,review:bindReview(review,String(row._id),version,p,plan.identityChanged)};
}
export type ProfileListQuery={q:string;status:string;sex:string;page:number;limit:number};
export class MongoPatientProfileRepository {
 async list(actor:Actor,q:ProfileListQuery){
  const filter:Record<string,unknown>={facilityId:O(actor.facilityId),...(q.status==='ALL'?{}:{status:q.status}),...(q.sex==='ALL'?{}:{sex:q.sex})};
  const pipeline:mongo.Document[]=[{$match:filter}];
  if(q.q){const search=parseBookingPatientSearch({q:q.q});if(!search)throw new BookingPatientError(400,'INVALID_PATIENT_SEARCH','Nhập từ 2–100 ký tự hợp lệ.');
   const conditions:Record<string,unknown>[]=[{patientCode:{$regex:search.codePattern,$options:'i'}},{normalizedFullName:{$regex:search.namePattern}}];
   if(search.id)conditions.push({_id:O(search.id)});else if(search.idPattern)conditions.push({$expr:{$regexMatch:{input:{$toString:'$_id'},regex:search.idPattern}}});
   if(search.phonePattern){const phoneMatch={$or:[{normalizedValue:{$regex:search.phonePattern}},{normalizedValue:{$in:search.phones}},{value:{$regex:search.phonePattern}}]};conditions.push({contacts:{$elemMatch:{type:'PHONE',...phoneMatch}}});
    pipeline.push({$lookup:{from:'user_accounts',localField:'_id',foreignField:'patientId',pipeline:[{$match:{accountType:'PATIENT',$or:[{phone:{$regex:search.phonePattern}},{phone:{$in:search.phones}}]}},{$project:{_id:0,phone:1}},{$limit:1}],as:'matchedAccounts'}});conditions.push({'matchedAccounts.0':{$exists:true}});}
   pipeline.push({$match:{$or:conditions}});
  }
  pipeline.push({$sort:{updatedAt:-1,_id:-1}},{$skip:(q.page-1)*q.limit},{$limit:q.limit+1},{$project:{_id:1,patientCode:1,fullName:1,dateOfBirth:1,sex:1,status:1,version:1,contacts:1,createdAt:1,updatedAt:1}});
  const rows=await db().collection('patients').aggregate(pipeline,{maxTimeMS:6000}).toArray();
  return {items:rows.slice(0,q.limit).map(summary),page:q.page,limit:q.limit,hasMore:rows.length>q.limit};
 }
 async detail(actor:Actor,id:string){const row=await find(actor,id);const profile=dataOf(row);const account=await db().collection('user_accounts').findOne({accountType:'PATIENT',patientId:row._id},{projection:{_id:1},maxTimeMS:3000});
  const merged=row.status==='MERGED'&&row.mergedIntoId instanceof Types.ObjectId?await db().collection('patients').findOne({_id:row.mergedIntoId,facilityId:O(actor.facilityId)},{projection:{_id:1,patientCode:1},maxTimeMS:3000}):null;
  return {...summary(row),fullName:profile.fullName,dateOfBirth:profile.dateOfBirth,sex:profile.sex,contacts:profile.contacts.map(c=>({type:c.type,value:c.value,isPrimary:c.isPrimary===true})),addresses:profile.addresses?.map(a=>({line:a.line,ward:a.ward,district:a.district,province:a.province,countryCode:a.countryCode}))??null,primary:primaryFields(profile),linkedAccount:!!account,mergedInto:merged?{patientId:String(merged._id),patientCode:String(merged.patientCode)}:null};}
 async inspect(actor:Actor,id:string,p:Registration,version:number){const row=await find(actor,id);const {review,plan}=await prepare(actor,row,p,version);return {review,changes:plan.changes,identityChanged:plan.identityChanged};}
 async update(actor:Actor,id:string,p:Registration,version:number,reason:string,confirmation:Confirmation){
  const facilityId=O(actor.facilityId),actorId=O(actor.accountId),staffId=O(actor.staffId),counterId=`${actor.facilityId}:patients`;
  const counters=db().collection<{_id:string;sequence:number;bookingPatientGuard?:number}>('code_counters');
  try{await counters.updateOne({_id:counterId},{$setOnInsert:{sequence:0}},{upsert:true,writeConcern:{w:'majority'}});}catch(e){if(!(e&&typeof e==='object'&&'code' in e&&e.code===11000))throw e;}
  return Patient.db.transaction(async session=>{
   const staff=await StaffModel.findOne({_id:staffId,userAccountId:actorId,facilityId,status:'ACTIVE',jobType:'RECEPTIONIST'}).session(session).lean().exec();if(!staff)throw new PermissionDeniedError();
   const authority=await acquireStaffCreateAuthority({actorAccountId:actorId,actorStaffId:staffId,facilityId},session,'pat.patient.update');
   // Same write guard and order as registration; all profile writes in these modules serialize per facility.
   const guard=await counters.updateOne({_id:counterId},{$inc:{bookingPatientGuard:1}},{session});if(guard.modifiedCount!==1)throw Error('PATIENT_UPDATE_GUARD_MISSING');
   const row=await find(actor,id,session),{plan,review}=await prepare(actor,row,p,version,session);
   if(review.level==='BLOCK')throw new BookingPatientError(409,'PATIENT_DUPLICATE_BLOCKED','Thông tin mới khớp mạnh với hồ sơ khác. Không thể lưu; cần đối chiếu danh tính.',review);
   if(!confirmationAllowed(review,confirmation.reviewToken,confirmation.confirmedDifferentPerson,confirmation.reason))throw new BookingPatientError(409,'PATIENT_DUPLICATE_REVIEW_REQUIRED','Kết quả đối chiếu đã thay đổi hoặc chưa xác nhận. Kiểm tra lại trước khi lưu.',review);
   if(!plan.changes.length)return {patientId:id,patientVersion:version,changed:false};
   const now=new Date(),set:Record<string,unknown>={updatedAt:now};
   for(const c of plan.changes){if(c.field==='fullName'){set.fullName=p.fullName;set.normalizedFullName=normalizePatientName(p.fullName);}if(c.field==='dateOfBirth')set.dateOfBirth=new Date(p.dateOfBirth+'T00:00:00.000Z');if(c.field==='sex')set.sex=p.sex;if(c.field==='phone'||c.field==='email')set.contacts=plan.contacts;if(c.field==='address')set.addresses=plan.addresses;}
   const r=await db().collection('patients').updateOne({_id:O(id),facilityId,status:'ACTIVE',mergedIntoId:null,version},{$set:set,$inc:{version:1}},{session});if(r.modifiedCount!==1)throw conflict();
   await db().collection('audit_events').insertOne({_id:new Types.ObjectId(),facilityId,actorId,actorRoleSnapshot:authority.roleCode,action:'IAM_PATIENT_PROFILE_UPDATED',targetType:'PATIENT',targetId:id,outcome:'SUCCESS',reason,correlationId:randomUUID(),occurredAt:now,createdAt:now,metadata:{actorStaffId:actor.staffId,beforeVersion:version,afterVersion:version+1,changes:plan.changes,duplicateLevel:review.level,matchedPatientIds:review.matches.map(m=>m.patientId),...(confirmation.confirmedDifferentPerson?{duplicateOverrideReason:confirmation.reason}:{})}},{session});
   return {patientId:id,patientVersion:version+1,changed:true};
  },tx);
 }
 async history(actor:Actor,id:string,page:number,limit:number){await find(actor,id);const facilityId=O(actor.facilityId);
  const rows=await db().collection('audit_events').aggregate([
   {$match:{facilityId,targetType:'PATIENT',targetId:id,action:{$in:['IAM_BOOKING_PATIENT_CREATED','IAM_PATIENT_PROFILE_CREATED','IAM_PATIENT_PROFILE_UPDATED']},outcome:'SUCCESS'}},{$sort:{occurredAt:-1,_id:-1}},{$skip:(page-1)*limit},{$limit:limit+1},
   {$lookup:{from:'staff',localField:'actorId',foreignField:'userAccountId',pipeline:[{$match:{facilityId}},{$project:{_id:0,fullName:1,staffCode:1}},{$limit:1}],as:'actorStaff'}},
   {$project:{_id:1,action:1,actorRoleSnapshot:1,occurredAt:1,reason:1,actorStaff:1,'metadata.changes':1,'metadata.duplicateLevel':1,'metadata.duplicateOverrideReason':1,'metadata.beforeVersion':1,'metadata.afterVersion':1}}
  ],{maxTimeMS:5000}).toArray();
  return {items:rows.slice(0,limit).map(r=>({id:String(r._id),action:r.action,actorName:r.actorStaff?.[0]?.fullName??null,actorCode:r.actorStaff?.[0]?.staffCode??null,actorRole:r.actorRoleSnapshot,occurredAt:iso(r.occurredAt),reason:r.reason??null,changes:Array.isArray(r.metadata?.changes)?r.metadata.changes.filter((c:mongo.Document)=>['fullName','dateOfBirth','sex','phone','email','address'].includes(c.field)).map((c:mongo.Document)=>({field:c.field,before:typeof c.before==='string'?c.before:null,after:typeof c.after==='string'?c.after:null})):[],duplicateLevel:r.metadata?.duplicateLevel??null,duplicateOverrideReason:r.metadata?.duplicateOverrideReason??null})),page,limit,hasMore:rows.length>limit};
 }
}
