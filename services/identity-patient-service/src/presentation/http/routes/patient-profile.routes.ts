import {json,type Router,type RequestHandler} from 'express';
import {PatientCreatedReportUseCase} from '../../../application/usecases/patient-created-report.use-case.js';
import {MongoPatientCreatedReportRepository} from '../../../infrastructure/database/mongoose/repositories/mongo-patient-created-report.repository.js';
import {rateLimit} from 'express-rate-limit';
import {z} from 'zod';
import {PermissionDeniedError} from '../../../application/errors/permission-denied.error.js';
import {normalizeRegistration} from '../../../domain/patient/booking-patient-registration.policy.js';
import {validId,validVersion,updateReason} from '../../../domain/patient/patient-profile.policy.js';
import {BookingPatientError,MongoBookingPatientRegistrationRepository,type Actor} from '../../../infrastructure/database/mongoose/repositories/mongo-booking-patient-registration.repository.js';
import {MongoPatientProfileRepository} from '../../../infrastructure/database/mongoose/repositories/mongo-patient-profile.repository.js';
import {createRequireFacilityPermissionMiddleware} from '../middlewares/require-facility-permission.middleware.js';
import type {AuthenticatedRequestHandler} from '../types/authenticated-request-handler.js';
import type {FacilityAuthorizedRequestHandler,FacilityAuthorizationLocals} from '../types/facility-authorized-request-handler.js';
import type {RoleCatalogRouteUseCases} from './register-role-catalog.route.js';
import type {PermissionCode} from '../../../domain/authorization/permission-registry.js';
const checkSchema=z.strictObject({patient:z.unknown(),expectedVersion:z.number().refine(validVersion)});
const confirmation={reviewToken:z.string().regex(/^[a-f0-9]{64}$/),confirmedDifferentPerson:z.boolean(),reason:z.string().max(500).nullable()};
const createSchema=z.strictObject({patient:z.unknown(),...confirmation});
const updateSchema=z.strictObject({patient:z.unknown(),expectedVersion:z.number().refine(validVersion),updateReason:z.string().refine(v=>updateReason(v)!==null),...confirmation});
const keyPattern=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const invalid=()=>new BookingPatientError(400,'INVALID_PATIENT_PROFILE','Thông tin hồ sơ hoặc yêu cầu không hợp lệ. Kiểm tra họ tên, ngày sinh, số điện thoại, email, phiên bản và lý do cập nhật.');
const requireJson:RequestHandler=(q,r,n)=>{if(!q.is('application/json')){r.status(415).json({error:{code:'UNSUPPORTED_MEDIA_TYPE',message:'Yêu cầu application/json'}});return;}n();};
function actor(locals:FacilityAuthorizationLocals,permission:PermissionCode,write=false):Actor{
 const a=locals.authenticatedAccount,s=locals.authorizedFacility;
 if(!a||!s||a.accountType!=='STAFF'||!a.staffId||s.accountId!==a.accountId||s.permission!==permission||s.scope.type!=='FACILITY'||(write?s.scope.jobType!=='RECEPTIONIST':!['RECEPTIONIST','MANAGER'].includes(s.scope.jobType??''))||![a.accountId,a.staffId,s.scope.facilityId].every(validId))throw new PermissionDeniedError();
 return {accountId:a.accountId,staffId:a.staffId,facilityId:s.scope.facilityId};
}
const pageValue=(v:unknown,defaultValue:number,max:number)=>{if(v===undefined)return defaultValue;if(typeof v!=='string'||! /^[1-9]\d*$/.test(v)||Number(v)>max)throw invalid();return Number(v);};
const input=(v:unknown)=>{const p=normalizeRegistration(v);if(!p)throw invalid();return p;};
const patientId=(v:unknown)=>{if(!validId(v))throw invalid();return v;};
const emptyQuery=(q:object)=>{if(Object.keys(q).length)throw invalid();};
const conf=(b:{reviewToken:string;confirmedDifferentPerson:boolean;reason:string|null})=>({reviewToken:b.reviewToken,confirmedDifferentPerson:b.confirmedDifferentPerson,reason:b.reason?.trim()??null});
export function registerPatientProfileRoutes(router:Router,authenticate:AuthenticatedRequestHandler,deps:RoleCatalogRouteUseCases){
 const repo=new MongoPatientProfileRepository(),registration=new MongoBookingPatientRegistrationRepository();
 const permission=(p:PermissionCode)=>createRequireFacilityPermissionMiddleware(p,deps.resolveStaffFacilityScopeUseCase,deps.requireStaffPermissionUseCase);
 const read=permission('pat.patient.read'),create=permission('pat.patient.create'),update=permission('pat.patient.update'),history=permission('pat.patient.history.read');
 const limit=(n:number)=>rateLimit({windowMs:60000,limit:n,standardHeaders:'draft-8',legacyHeaders:false,message:{error:{code:'TOO_MANY_REQUESTS',message:'Quá nhiều yêu cầu. Vui lòng thử lại sau.'}}});
 const readLimit=limit(120),checkLimit=limit(30),writeLimit=limit(15),parse=json({limit:'8kb',strict:true,inflate:false});
 const wrap=(handler:FacilityAuthorizedRequestHandler):FacilityAuthorizedRequestHandler=>async(q,r,n)=>{try{await handler(q,r,n);}catch(e){
  if(e instanceof BookingPatientError){r.status(e.status).json({error:{code:e.code,message:e.message,...(e.review?{review:e.review}:{})}});return;}
  if(e&&typeof e==='object'&&'code' in e&&e.code===11000){r.status(409).json({error:{code:'PATIENT_WRITE_CONFLICT',message:'Có thao tác đồng thời. Tải lại hồ sơ hoặc thử lại cùng yêu cầu tạo.'}});return;}
  n(e);
 }};
 const createdReport=new PatientCreatedReportUseCase(new MongoPatientCreatedReportRepository());
 router.get('/patients/statistics/created',authenticate,read,readLimit,wrap(async(q,r)=>{
  const a=actor(r.locals,'pat.patient.read');try{r.json({data:await createdReport.execute(a.facilityId,q.query)});}catch(e){if(e instanceof Error&&e.message==='INVALID_REPORT_QUERY'){r.status(400).json({error:{code:'INVALID_REPORT_QUERY',message:'Khoảng ngày không hợp lệ (tối đa 92 ngày).'}});return;}r.status(503).json({error:{code:'REPORT_UNAVAILABLE',message:'Chưa thể thống kê hồ sơ bệnh nhân.'}});}
 }));
 router.get('/patients',authenticate,read,readLimit,wrap(async(q,r)=>{
  const a=actor(r.locals,'pat.patient.read');if(Object.keys(q.query).some(k=>!['q','status','sex','page','limit'].includes(k)))throw invalid();
  const term=q.query.q??'',status=q.query.status??'ALL',sex=q.query.sex??'ALL';
  if(typeof term!=='string'||term.length>100||/\p{Cc}/u.test(term)||(term.trim().length===1)||typeof status!=='string'||!['ALL','ACTIVE','INACTIVE','MERGED'].includes(status)||typeof sex!=='string'||!['ALL','MALE','FEMALE','OTHER','UNKNOWN'].includes(sex))throw invalid();
  const data=await repo.list(a,{q:term.trim(),status,sex,page:pageValue(q.query.page,1,1000),limit:pageValue(q.query.limit,20,50)});r.json({data:data.items,pagination:{page:data.page,limit:data.limit,hasMore:data.hasMore}});
 }));
 // Keep existing booking-only endpoints and permission intact. New endpoints use separate profile permissions.
 router.post('/patients/management/duplicate-check',authenticate,read,create,checkLimit,requireJson,parse,wrap(async(q,r)=>{
  const a=actor(r.locals,'pat.patient.create',true);emptyQuery(q.query);r.json({data:await registration.inspect(a,input(q.body))});
 }));
 router.post('/patients/management',authenticate,read,create,writeLimit,requireJson,parse,wrap(async(q,r)=>{
  const a=actor(r.locals,'pat.patient.create',true);emptyQuery(q.query);const b=createSchema.safeParse(q.body),key=q.get('idempotency-key');if(!b.success||!key||!keyPattern.test(key))throw invalid();
  const result=await registration.create(a,input(b.data.patient),key.toLowerCase(),conf(b.data),'pat.patient.create');r.status(result.replayed?200:201).json(result);
 }));
 router.get('/patients/:patientId/history',authenticate,read,history,readLimit,wrap(async(q,r)=>{
  const a=actor(r.locals,'pat.patient.history.read');if(Object.keys(q.query).some(k=>!['page','limit'].includes(k)))throw invalid();
  const data=await repo.history(a,patientId(q.params.patientId),pageValue(q.query.page,1,1000),pageValue(q.query.limit,20,50));r.json({data:data.items,pagination:{page:data.page,limit:data.limit,hasMore:data.hasMore}});
 }));
 router.get('/patients/:patientId',authenticate,read,readLimit,wrap(async(q,r)=>{const a=actor(r.locals,'pat.patient.read');emptyQuery(q.query);r.json({data:await repo.detail(a,patientId(q.params.patientId))});}));
 router.post('/patients/:patientId/duplicate-check',authenticate,read,update,checkLimit,requireJson,parse,wrap(async(q,r)=>{
  const a=actor(r.locals,'pat.patient.update',true);emptyQuery(q.query);const b=checkSchema.safeParse(q.body);if(!b.success)throw invalid();r.json({data:await repo.inspect(a,patientId(q.params.patientId),input(b.data.patient),b.data.expectedVersion)});
 }));
 router.patch('/patients/:patientId',authenticate,read,update,writeLimit,requireJson,parse,wrap(async(q,r)=>{
  const a=actor(r.locals,'pat.patient.update',true);emptyQuery(q.query);const b=updateSchema.safeParse(q.body);if(!b.success)throw invalid();r.json({data:await repo.update(a,patientId(q.params.patientId),input(b.data.patient),b.data.expectedVersion,updateReason(b.data.updateReason)!,conf(b.data))});
 }));
}
