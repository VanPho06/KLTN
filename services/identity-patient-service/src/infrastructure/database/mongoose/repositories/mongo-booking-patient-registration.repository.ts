import { randomUUID } from 'node:crypto';
import { Types, type ClientSession } from 'mongoose';
import { Patient } from '../models/patient.model.js';
import { StaffModel } from '../models/staff.model.js';
import { acquireStaffCreateAuthority } from './acquire-staff-create-authority.js';
import { PermissionDeniedError } from '../../../../application/errors/permission-denied.error.js';
import { escapeRegex, normalizePatientName } from '../../../../application/usecases/booking-patient-search-query.js';
import { buildReview, confirmationAllowed, digest, phoneAliases, normalizeBookingPhone, type Candidate, type Registration, type Review } from '../../../../domain/patient/booking-patient-registration.policy.js';
import { codeNumber, formatBusinessCode } from './business-code.js';
export class BookingPatientError extends Error {
 constructor(readonly status:number,readonly code:string,message:string,readonly review?:Review){super(message);}
}
export type Actor={accountId:string;staffId:string;facilityId:string};
export type Confirmation={reviewToken:string;confirmedDifferentPerson:boolean;reason:string|null};
type Receipt={_id:string;actorAccountId:string;fingerprint:string;patientId:Types.ObjectId;createdAt:Date};
type Counter={_id:string;sequence:number;bookingPatientGuard?:number};
const O=(id:string)=>new Types.ObjectId(id);
const transactionOptions={readPreference:'primary',readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:10000} as const;
function db(){const d=Patient.db.db;if(!d||d.databaseName!=='shms_identity_patient')throw Error('S1_DB_UNAVAILABLE');return d;}
const fail=(status:number,code:string,msg:string,review?:Review):never=>{throw new BookingPatientError(status,code,msg,review);};
const limit=50;
function oid(v:unknown):string|null{return v instanceof Types.ObjectId?v.toHexString():null;}
export async function reviewFor(facilityId:Types.ObjectId,p:Registration,session?:ClientSession,excludeId?:Types.ObjectId,extra?:{phones:readonly string[];emails:readonly string[]}):Promise<Review>{
 const normalizedPhones=[...new Set([p.phone,...(extra?.phones??[])])],phones=normalizedPhones.flatMap(phoneAliases);
 const emails=[...new Set([...(p.email?[p.email]:[]),...(extra?.emails??[])])].map(v=>new RegExp('^'+escapeRegex(v)+'$','i'));
 // Legacy contact formatting: match only the same complete number, with optional separators.
 const separators='[\\s().-]*';
 const phoneValues=[...phones,...phones.map(v=>new RegExp('^'+separators+Array.from(v).map(escapeRegex).join(separators)+separators+'$'))];
 const start=new Date(p.dateOfBirth+'T00:00:00.000Z'),end=new Date(start.getTime()+86400000);
 const accountConditions:Record<string,unknown>[]=[{phone:{$in:phoneValues}}];if(emails.length)accountConditions.push({email:{$in:emails}});
 const contactPhone={contacts:{$elemMatch:{type:'PHONE',$or:[{normalizedValue:{$in:phoneValues}},{value:{$in:phoneValues}}]}}};
 const contactEmail=emails.length?{contacts:{$elemMatch:{type:'EMAIL',$or:[{normalizedValue:{$in:emails}},{value:{$in:emails}}]}}}:null;
 const conditions:Record<string,unknown>[]=[{normalizedFullName:normalizePatientName(p.fullName),dateOfBirth:{$gte:start,$lt:end}},{normalizedFullName:{$in:[null,'']},dateOfBirth:{$gte:start,$lt:end}},contactPhone,{'matchedAccounts.0':{$exists:true}}];if(contactEmail)conditions.push(contactEmail);
 // Scope to facility FIRST. Include inactive and merged records, plus contacts on linked PATIENT accounts.
 const rows=await db().collection('patients').aggregate([
  {$match:{facilityId,...(excludeId?{_id:{$ne:excludeId}}:{})}},
  {$lookup:{from:'user_accounts',localField:'_id',foreignField:'patientId',pipeline:[{$match:{accountType:'PATIENT',$or:accountConditions}},{$project:{_id:0,phone:1,email:1}},{$limit:2}],as:'matchedAccounts'}},
  {$match:{$or:conditions}},{$sort:{_id:1}},{$limit:limit+1},
  {$project:{_id:1,patientCode:1,fullName:1,dateOfBirth:1,sex:1,status:1,mergedIntoId:1,version:1,contacts:1,matchedAccounts:1}},
 ],{maxTimeMS:6000,...(session?{session}:{})}).toArray();
 // Do not expose a merged target ID unless it is a bookable profile in the same facility.
 const targetIds=rows.slice(0,limit).map(row=>row.mergedIntoId).filter((id):id is Types.ObjectId=>id instanceof Types.ObjectId);
 const mergedTargets=targetIds.length?await db().collection('patients').find({_id:{$in:targetIds},facilityId,status:'ACTIVE',mergedIntoId:null},{projection:{_id:1},maxTimeMS:2000,...(session?{session}:{})}).toArray():[];
 const visibleTargets=new Set(mergedTargets.map(row=>String(row._id)));
 const candidates:Candidate[]=rows.slice(0,limit).map(row=>{
  const patientId=oid(row._id);if(!patientId||typeof row.fullName!=='string'||typeof row.patientCode!=='string')throw Error('INVALID_PATIENT_STORAGE');
  const contacts=Array.isArray(row.contacts)?row.contacts:[],accounts=Array.isArray(row.matchedAccounts)?row.matchedAccounts:[];
  const phoneMatched=(v:unknown)=>{const n=normalizeBookingPhone(v);return n!==null&&normalizedPhones.includes(n);};
  const matchedPhone=contacts.find(c=>c?.type==='PHONE'&&(phoneMatched(c.normalizedValue)||phoneMatched(c.value)));
  const matchedAccount=accounts.find(a=>phoneMatched(a.phone));
  const phoneMatch=!!matchedPhone||!!matchedAccount;
  const emailMatched=(v:unknown)=>typeof v==='string'&&emails.some(email=>email.test(v));
  const emailMatch=contacts.some(c=>c?.type==='EMAIL'&&[c.normalizedValue,c.value].some(emailMatched))||accounts.some(a=>emailMatched(a.email));
  const primary=contacts.find(c=>c?.type==='PHONE'&&c.isPrimary)||contacts.find(c=>c?.type==='PHONE');
  const hint=phoneMatch?(normalizeBookingPhone(matchedPhone?.normalizedValue)??normalizeBookingPhone(matchedPhone?.value)??normalizeBookingPhone(matchedAccount?.phone)??p.phone):typeof primary?.normalizedValue==='string'?primary.normalizedValue:null;
  return {patientId,patientCode:row.patientCode,fullName:row.fullName,dateOfBirth:row.dateOfBirth instanceof Date&&Number.isFinite(row.dateOfBirth.getTime())?row.dateOfBirth.toISOString().slice(0,10):null,sex:String(row.sex??'UNKNOWN'),status:String(row.status??'UNKNOWN'),mergedIntoId:row.mergedIntoId==null?null:(visibleTargets.has(String(row.mergedIntoId))?oid(row.mergedIntoId)??'UNAVAILABLE':'UNAVAILABLE'),version:Number.isSafeInteger(row.version)?row.version:null,phoneMatch,emailMatch,phoneHint:hint&&hint.replace(/\D/g,'').length>=4?'•••• '+hint.replace(/\D/g,'').slice(-4):null};
 });
 return buildReview(p,candidates,rows.length>limit);
}
async function assertCodeIndex(){
 const indexes=await db().collection('patients').listIndexes().toArray();
 if(!indexes.some(i=>JSON.stringify(i.key)===JSON.stringify({facilityId:1,patientCode:1})&&i.unique===true&&!i.sparse&&!i.partialFilterExpression&&(!i.collation||i.collation.locale==='simple')))fail(503,'PATIENT_CODE_INDEX_REQUIRED','Thiếu unique index mã bệnh nhân theo cơ sở. Liên hệ quản trị viên kỹ thuật.');
}
async function resultFor(facilityId:Types.ObjectId,patientId:Types.ObjectId,session:ClientSession){
 const row=await db().collection('patients').findOne({_id:patientId,facilityId,status:'ACTIVE',mergedIntoId:null},{session,projection:{_id:1,patientCode:1,fullName:1,version:1}});
 if(!row||typeof row.patientCode!=='string'||typeof row.fullName!=='string'||!Number.isSafeInteger(row.version))return fail(409,'PATIENT_NOT_BOOKABLE','Hồ sơ đã tạo không còn đủ điều kiện đặt lịch; tìm lại hồ sơ hoặc liên hệ quản trị viên.');
 return {patientId:patientId.toHexString(),patientCode:row.patientCode,fullName:row.fullName,patientVersion:Number(row.version)};
}
export class MongoBookingPatientRegistrationRepository {
 async inspect(actor:Actor,p:Registration){return reviewFor(O(actor.facilityId),p);}
 async create(actor:Actor,p:Registration,key:string,confirmation:Confirmation,permission:'apt.appointment.create'|'pat.patient.create'='apt.appointment.create'){
  await assertCodeIndex();
  // Provision the receipt collection outside the snapshot transaction (first deployment).
  const database=db();
  if(!await database.listCollections({name:'booking_patient_requests'},{nameOnly:true}).hasNext()){
   try{await database.createCollection('booking_patient_requests');}catch(e){if(!(e&&typeof e==='object'&&'code' in e&&e.code===48))throw e;}
  }
  const facilityId=O(actor.facilityId),actorId=O(actor.accountId),staffId=O(actor.staffId),counterId=`${actor.facilityId}:patients`;
  const receiptId=`${actor.facilityId}:${actor.accountId}:${key}`,fingerprint=digest({p,confirmation});
  // The shared facility counter is also the write guard: concurrent creates must serialize even across different receptionists/roles.
  // First-use upsert is outside the transaction; it never resets the existing sequence.
  const counters=db().collection<Counter>('code_counters');
  try{await counters.updateOne({_id:counterId},{$setOnInsert:{sequence:0}},{upsert:true,writeConcern:{w:'majority'}});}catch(e){if(!(e&&typeof e==='object'&&'code' in e&&e.code===11000))throw e;}
  return Patient.db.transaction(async session=>{
   const staff=await StaffModel.findOne({_id:staffId,userAccountId:actorId,facilityId,status:'ACTIVE',jobType:'RECEPTIONIST'}).session(session).lean().exec();if(!staff)throw new PermissionDeniedError();
   const authority=await acquireStaffCreateAuthority({actorAccountId:actorId,actorStaffId:staffId,facilityId},session,permission);
   const guard=await counters.updateOne({_id:counterId},{$inc:{bookingPatientGuard:1}},{session});if(guard.modifiedCount!==1)throw Error('PATIENT_CREATE_GUARD_MISSING');
   const receipts=db().collection<Receipt>('booking_patient_requests');
   const prior=await receipts.findOne({_id:receiptId},{session});
   if(prior){if(prior.actorAccountId!==actor.accountId||prior.fingerprint!==fingerprint)return fail(409,'IDEMPOTENCY_CONFLICT','Yêu cầu đã được dùng với dữ liệu khác. Tìm lại hồ sơ trước khi gửi yêu cầu mới.');return {data:await resultFor(facilityId,prior.patientId,session),replayed:true};}
   const review=await reviewFor(facilityId,p,session);
   if(review.level==='BLOCK')return fail(409,'PATIENT_DUPLICATE_BLOCKED','Có hồ sơ trùng thông tin định danh hoặc không thể kiểm tra đầy đủ. Không tạo mới; đối chiếu hồ sơ hiện có.',review);
   if(!confirmationAllowed(review,confirmation.reviewToken,confirmation.confirmedDifferentPerson,confirmation.reason))return fail(409,'PATIENT_DUPLICATE_REVIEW_REQUIRED','Kết quả đối chiếu chưa được xác nhận hoặc đã thay đổi. Kiểm tra lại danh sách cảnh báo.',review);
   const top=await db().collection('patients').findOne({facilityId,patientCode:{$regex:'^BN-[0-9]{6}$'}},{session,sort:{patientCode:-1},projection:{patientCode:1},maxTimeMS:3000});
   await counters.updateOne({_id:counterId},{$max:{sequence:codeNumber(top?.patientCode,'BN')}},{session});
   const next=await counters.findOneAndUpdate({_id:counterId,sequence:{$gte:0,$lt:999999}},{$inc:{sequence:1}},{session,returnDocument:'after',includeResultMetadata:false});
   if(!next)return fail(409,'PATIENT_CODE_LIMIT','Không thể cấp thêm mã bệnh nhân. Liên hệ quản trị viên kỹ thuật.');
   const patientCode=formatBusinessCode('BN',next.sequence),now=new Date();
   const contacts=[{type:'PHONE',value:p.phone,normalizedValue:p.phone,isPrimary:true},...(p.email?[{type:'EMAIL',value:p.email,normalizedValue:p.email,isPrimary:false}]:[])];
   const doc=new Patient({facilityId,patientCode,fullName:p.fullName,normalizedFullName:normalizePatientName(p.fullName),dateOfBirth:new Date(p.dateOfBirth+'T00:00:00.000Z'),sex:p.sex,contacts,addresses:p.address?[{line:p.address,countryCode:'VN'}]:null,status:'ACTIVE',mergedIntoId:null});
   await doc.save({session});
   await receipts.insertOne({_id:receiptId,actorAccountId:actor.accountId,fingerprint,patientId:doc._id,createdAt:now},{session});
   await db().collection('audit_events').insertOne({_id:new Types.ObjectId(),facilityId,actorId,actorRoleSnapshot:authority.roleCode,action:permission==='pat.patient.create'?'IAM_PATIENT_PROFILE_CREATED':'IAM_BOOKING_PATIENT_CREATED',targetType:'PATIENT',targetId:doc._id.toHexString(),outcome:'SUCCESS',reason:permission==='pat.patient.create'?'Tạo hồ sơ từ quản lý bệnh nhân':'Tạo hồ sơ phục vụ đặt lịch',correlationId:randomUUID(),occurredAt:now,createdAt:now,metadata:{actorStaffId:actor.staffId,duplicateLevel:review.level,matchedPatientIds:review.matches.map(m=>m.patientId),...(confirmation.confirmedDifferentPerson?{duplicateOverrideReason:confirmation.reason}:{})}},{session});
   return {data:await resultFor(facilityId,doc._id,session),replayed:false};
  },transactionOptions);
 }
}
