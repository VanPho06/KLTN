import {json,type Router,type RequestHandler} from 'express';
import {rateLimit,ipKeyGenerator} from 'express-rate-limit';
import type {PatientSelfServiceUseCases} from '../../../application/usecases/patient-self-service.use-cases.js';
import type {PhoneVerificationRequestLimiter} from '../../../application/ports/phone-verification-request-limiter.js';
import {PatientPortalError,exact,phone,fail} from '../../../domain/patient/patient-portal.policy.js';
import {createRequireFacilityPermissionMiddleware} from '../middlewares/require-facility-permission.middleware.js';
import type {AuthenticatedRequestHandler} from '../types/authenticated-request-handler.js';
import type {FacilityAuthorizedRequestHandler,FacilityAuthorizationLocals} from '../types/facility-authorized-request-handler.js';
import type {RoleCatalogRouteUseCases} from './register-role-catalog.route.js';
import {PermissionDeniedError} from '../../../application/errors/permission-denied.error.js';
const jsonOnly:RequestHandler=(q,r,n)=>{if(!q.is('application/json')){r.status(415).json({error:{code:'UNSUPPORTED_MEDIA_TYPE',message:'Yêu cầu application/json'}});return;}n();};
const parse=json({limit:'8kb',strict:true,inflate:false});
const account=(l:FacilityAuthorizationLocals)=>{if(!l.authenticatedAccount)throw new PermissionDeniedError();return l.authenticatedAccount;};
function staff(l:FacilityAuthorizationLocals){const a=account(l),s=l.authorizedFacility;if(a.accountType!=='STAFF'||!a.staffId||!s||s.accountId!==a.accountId||s.permission!=='pat.patient.portal.manage'||s.scope.type!=='FACILITY'||s.scope.jobType!=='RECEPTIONIST')throw new PermissionDeniedError();return {accountId:a.accountId,staffId:a.staffId,facilityId:s.scope.facilityId};}
const wrap=(h:FacilityAuthorizedRequestHandler,allowed:readonly string[]=[]):FacilityAuthorizedRequestHandler=>async(q,r,n)=>{try{if(Object.keys(q.query).some(k=>!allowed.includes(k)))fail(400,'INVALID_QUERY','Không nhận query.');await h(q,r,n);}catch(e){if(e instanceof PatientPortalError){r.status(e.status).json({error:{code:e.code,message:e.message}});return;}if(e&&typeof e==='object'&&'code'in e&&e.code===11000){r.status(409).json({error:{code:'PROFILE_CONFLICT',message:'Dữ liệu đã thay đổi, hãy tải lại.'}});return;}n(e);}};
export function registerPatientSelfServiceRoutes(r:Router,auth:AuthenticatedRequestHandler,deps:RoleCatalogRouteUseCases,u:PatientSelfServiceUseCases,otpLimiter:PhoneVerificationRequestLimiter){
 const limit=rateLimit({windowMs:60000,limit:20,standardHeaders:'draft-8',legacyHeaders:false,message:{error:{code:'RATE_LIMITED',message:'Quá nhiều yêu cầu. Thử lại sau.'}}});
 const read= createRequireFacilityPermissionMiddleware('pat.patient.read',deps.resolveStaffFacilityScopeUseCase,deps.requireStaffPermissionUseCase),manage=createRequireFacilityPermissionMiddleware('pat.patient.portal.manage',deps.resolveStaffFacilityScopeUseCase,deps.requireStaffPermissionUseCase);
 r.get('/patient/profile',auth,wrap(async(_q,s)=>{s.json({data:await u.profile(account(s.locals))});}));
 r.post('/patient/profile',auth,limit,jsonOnly,parse,wrap(async(q,s)=>{s.json({data:await u.create(account(s.locals),q.body)});}));
 r.post('/patient/link',auth,limit,jsonOnly,parse,wrap(async(q,s)=>{s.json({data:await u.claim(account(s.locals),q.body)});}));
 r.get('/patient/profile-request',auth,wrap(async(_q,s)=>{s.json({data:await u.ownRequest(account(s.locals))});}));
 r.post('/patient/profile-request',auth,limit,jsonOnly,parse,wrap(async(q,s)=>{s.status(201).json({data:await u.request(account(s.locals),q.body)});}));
 r.post('/patient/change-password',auth,limit,jsonOnly,parse,wrap(async(q,s)=>{s.json({data:await u.changePassword(account(s.locals),q.body)});}));
 r.post('/patient/password-reset/request',limit,jsonOnly,parse,wrap(async(q,s)=>{await otpLimiter.consumeIp(ipKeyGenerator(q.ip??q.socket.remoteAddress??'unknown'));await otpLimiter.consumePhone(phone(exact(q.body,['phone']).phone));s.status(202).json({data:await u.requestReset(q.body)});}));
 r.post('/patient/password-reset/complete',limit,jsonOnly,parse,wrap(async(q,s)=>{await otpLimiter.consumeIp(ipKeyGenerator(q.ip??q.socket.remoteAddress??'unknown'));s.json({data:await u.reset(q.body)});}));
 r.post('/patients/:patientId/portal-link',auth,read,manage,limit,jsonOnly,parse,wrap(async(q,s)=>{s.json({data:await u.issue(staff(s.locals),q.params.patientId,q.body)});}));
 r.get('/patients/portal-requests/pending',auth,read,manage,wrap(async(q,s)=>{s.json({data:await u.pendingRequests(staff(s.locals),q.query.page)});},['page']));
 r.get('/patients/:patientId/portal-request',auth,read,manage,wrap(async(q,s)=>{s.json({data:await u.staffRequest(staff(s.locals),q.params.patientId)});}));
 r.post('/patients/:patientId/portal-request/decide',auth,read,manage,limit,jsonOnly,parse,wrap(async(q,s)=>{s.json({data:await u.decide(staff(s.locals),q.params.patientId,q.body)});}));
}
