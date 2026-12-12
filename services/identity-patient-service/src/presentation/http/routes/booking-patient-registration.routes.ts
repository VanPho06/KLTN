import {json,type Router,type RequestHandler} from 'express';
import {rateLimit} from 'express-rate-limit';
import {z} from 'zod';
import {PermissionDeniedError} from '../../../application/errors/permission-denied.error.js';
import {normalizeRegistration} from '../../../domain/patient/booking-patient-registration.policy.js';
import {BookingPatientError,MongoBookingPatientRegistrationRepository,type Actor} from '../../../infrastructure/database/mongoose/repositories/mongo-booking-patient-registration.repository.js';
import {createRequireFacilityPermissionMiddleware} from '../middlewares/require-facility-permission.middleware.js';
import type {AuthenticatedRequestHandler} from '../types/authenticated-request-handler.js';
import type {FacilityAuthorizedRequestHandler,FacilityAuthorizationLocals} from '../types/facility-authorized-request-handler.js';
import type {RoleCatalogRouteUseCases} from './register-role-catalog.route.js';
const permission='apt.appointment.create' as const;
const createSchema=z.strictObject({patient:z.unknown(),reviewToken:z.string().regex(/^[a-f0-9]{64}$/),confirmedDifferentPerson:z.boolean(),reason:z.string().max(500).nullable()});
const id=/^[a-f0-9]{24}$/;
const keyPattern=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
function actor(locals:FacilityAuthorizationLocals):Actor{
 const a=locals.authenticatedAccount,s=locals.authorizedFacility;
 if(!a||!s||a.accountType!=='STAFF'||!a.staffId||s.accountId!==a.accountId||s.permission!==permission||s.scope.type!=='FACILITY'||s.scope.jobType!=='RECEPTIONIST'||![a.accountId,a.staffId,s.scope.facilityId].every(v=>id.test(v)))throw new PermissionDeniedError();
 return {accountId:a.accountId,staffId:a.staffId,facilityId:s.scope.facilityId};
}
const invalid=()=>new BookingPatientError(400,'INVALID_PATIENT_REGISTRATION','Kiểm tra họ tên, ngày sinh hợp lệ, giới tính, số điện thoại Việt Nam 10 chữ số (hoặc +84), email và địa chỉ.');
const requireJson:RequestHandler=(q,r,n)=>{if(!q.is('application/json')){r.status(415).json({error:{code:'UNSUPPORTED_MEDIA_TYPE',message:'Yêu cầu application/json'}});return;}n();};
export function registerBookingPatientRegistrationRoutes(router:Router,authenticate:AuthenticatedRequestHandler,deps:RoleCatalogRouteUseCases){
 const repo=new MongoBookingPatientRegistrationRepository();
 const requirePermission=createRequireFacilityPermissionMiddleware(permission,deps.resolveStaffFacilityScopeUseCase,deps.requireStaffPermissionUseCase);
 const checkLimit=rateLimit({windowMs:60000,limit:30,standardHeaders:'draft-8',legacyHeaders:false,message:{error:{code:'TOO_MANY_REQUESTS',message:'Kiểm tra quá nhiều lần. Vui lòng thử lại sau.'}}});
 const writeLimit=rateLimit({windowMs:60000,limit:15,standardHeaders:'draft-8',legacyHeaders:false,message:{error:{code:'TOO_MANY_REQUESTS',message:'Tạo hồ sơ quá nhiều lần. Vui lòng thử lại sau với cùng yêu cầu.'}}});
 const handler=(write:boolean):FacilityAuthorizedRequestHandler=>async(q,r,n)=>{try{
  const a=actor(r.locals);if(Object.keys(q.query).length)throw invalid();
  if(!write){const p=normalizeRegistration(q.body);if(!p)throw invalid();r.json({data:await repo.inspect(a,p)});return;}
  const b=createSchema.safeParse(q.body),key=q.get('idempotency-key');if(!b.success||!key||!keyPattern.test(key))throw invalid();
  const p=normalizeRegistration(b.data.patient);if(!p)throw invalid();
  const result=await repo.create(a,p,key.toLowerCase(),{reviewToken:b.data.reviewToken,confirmedDifferentPerson:b.data.confirmedDifferentPerson,reason:b.data.reason?.trim()??null});
  r.status(result.replayed?200:201).json(result);
 }catch(e){
  if(e instanceof BookingPatientError){r.status(e.status).json({error:{code:e.code,message:e.message,...(e.review?{review:e.review}:{})}});return;}
  if(e&&typeof e==='object'&&'code' in e&&e.code===11000){r.status(409).json({error:{code:'PATIENT_CREATE_CONFLICT',message:'Có thao tác đồng thời. Kiểm tra lại hồ sơ hoặc thử lại cùng yêu cầu.'}});return;}
  n(e);
 }};
 const parse=json({limit:'8kb',strict:true,inflate:false});
 router.post('/patients/duplicate-check',authenticate,requirePermission,checkLimit,requireJson,parse,handler(false));
 router.post('/patients',authenticate,requirePermission,writeLimit,requireJson,parse,handler(true));
}
