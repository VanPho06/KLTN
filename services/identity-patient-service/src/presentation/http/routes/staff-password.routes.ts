import { json,type Router,type RequestHandler } from 'express';
import { Buffer } from 'node:buffer';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { PermissionDeniedError } from '../../../application/errors/permission-denied.error.js';
import { InvalidCredentialsError,type VerifyCredentialsUseCase } from '../../../application/usecases/verify-credentials.use-case.js';
import { personalPasswordValid,reasonValid,versionValid } from '../../../domain/authorization/staff-password.policy.js';
import { MongoStaffPasswordRepository,StaffPasswordError } from '../../../infrastructure/database/mongoose/repositories/mongo-staff-password.repository.js';
import { createRequireFacilityPermissionMiddleware } from '../middlewares/require-facility-permission.middleware.js';
import type { AuthenticatedRequestHandler } from '../types/authenticated-request-handler.js';
import type { FacilityAuthorizedRequestHandler } from '../types/facility-authorized-request-handler.js';
import type { RoleCatalogRouteUseCases } from './register-role-catalog.route.js';
const id=z.string().regex(/^[a-f0-9]{24}$/);
const password=z.string().min(1).refine(v=>Buffer.byteLength(v,'utf8')<=72&&!v.includes('\u0000'));
const newPassword=z.string().refine(personalPasswordValid);
const forcedBody=z.strictObject({identifier:z.strictObject({type:z.enum(['EMAIL','PHONE']),value:z.string().trim().min(1).max(254)}),currentPassword:password,newPassword});
const selfBody=z.strictObject({currentPassword:password,newPassword});
const resetBody=z.strictObject({expectedTokenVersion:z.number().refine(versionValid),reason:z.string().refine(reasonValid),identityVerified:z.literal(true)});
const requireJson:RequestHandler=(q,r,n)=>{if(!q.is('application/json')){r.status(415).json({error:{code:'UNSUPPORTED_MEDIA_TYPE',message:'Yêu cầu application/json'}});return;}n();};
const bad=()=>new StaffPasswordError(400,'INVALID_PASSWORD_INPUT','Dữ liệu không hợp lệ. Mật khẩu mới cần ít nhất 12 ký tự và tối đa 72 byte UTF-8.');
function respond(e:unknown,r:Parameters<RequestHandler>[1],n:Parameters<RequestHandler>[2]){if(e instanceof StaffPasswordError){r.status(e.status).json({error:{code:e.code,message:e.message}});return;}n(e);}
export function registerStaffPasswordRoutes(router:Router,authenticate:AuthenticatedRequestHandler,deps:RoleCatalogRouteUseCases,credentials:VerifyCredentialsUseCase){
 const repo=new MongoStaffPasswordRepository();
 const permission=createRequireFacilityPermissionMiddleware('iam.staff.update',deps.resolveStaffFacilityScopeUseCase,deps.requireStaffPermissionUseCase);
 const limit=rateLimit({windowMs:60_000,limit:10,standardHeaders:'draft-8',legacyHeaders:false,message:{error:{code:'TOO_MANY_REQUESTS',message:'Quá nhiều yêu cầu; vui lòng thử lại sau.'}}});
 const readLimit=rateLimit({windowMs:60_000,limit:60,standardHeaders:'draft-8',legacyHeaders:false});
 const body=json({limit:'4kb',strict:true,inflate:false});
 const admin=(write:boolean):FacilityAuthorizedRequestHandler=>async(q,r,n)=>{try{
  const a=r.locals.authenticatedAccount,s=r.locals.authorizedFacility;
  if(!a||!s||a.accountType!=='STAFF'||!a.staffId||s.accountId!==a.accountId||s.permission!=='iam.staff.update'||s.scope.jobType!=='ADMIN')throw new PermissionDeniedError();
  const parsed=id.safeParse(q.params.staffId);if(!parsed.success||Object.keys(q.query).length)throw bad();
  const actor={accountId:a.accountId,staffId:a.staffId,facilityId:s.scope.facilityId};
  if(!write){r.json({data:await repo.read(actor,parsed.data)});return;}
  const b=resetBody.safeParse(q.body);if(!b.success)throw bad();
  r.json({data:await repo.reset(actor,parsed.data,b.data.expectedTokenVersion,b.data.reason.trim())});
 }catch(e){respond(e,r,n);}};
 router.get('/staff/:staffId/password-reset',authenticate,permission,readLimit,admin(false));
 router.post('/staff/:staffId/password-reset',authenticate,permission,limit,requireJson,body,admin(true));
 router.post('/password-change-required/complete',limit,requireJson,body,async(q,r,n)=>{try{
  const b=forcedBody.safeParse(q.body);if(!b.success||Object.keys(q.query).length)throw bad();
  const a=await credentials.execute({identifier:b.data.identifier,password:b.data.currentPassword});
  if(a.accountType!=='STAFF'||a.mustChangePassword!==true)throw new InvalidCredentialsError();
  r.json({data:await repo.change(a.accountId,a.tokenVersion,true,b.data.currentPassword,b.data.newPassword)});
 }catch(e){respond(e,r,n);}});
 const self:AuthenticatedRequestHandler=async(q,r,n)=>{try{
  const account=r.locals.authenticatedAccount;if(!account||account.accountType!=='STAFF'||!account.staffId)throw new PermissionDeniedError();
  const b=selfBody.safeParse(q.body);if(!b.success||Object.keys(q.query).length)throw bad();
  const identifier=account.phone?{type:'PHONE' as const,value:account.phone}:account.email?{type:'EMAIL' as const,value:account.email}:null;if(!identifier)throw new PermissionDeniedError();
  const a=await credentials.execute({identifier,password:b.data.currentPassword});
  if(a.accountType!=='STAFF'||a.accountId!==account.accountId||a.mustChangePassword===true)throw new InvalidCredentialsError();
  r.json({data:await repo.change(a.accountId,a.tokenVersion,false,b.data.currentPassword,b.data.newPassword)});
 }catch(e){if(e instanceof InvalidCredentialsError){r.status(400).json({error:{code:'INVALID_CURRENT_PASSWORD',message:'Mật khẩu hiện tại không đúng hoặc tài khoản chưa đủ điều kiện.'}});return;}respond(e,r,n);}};
 router.post('/me/change-password',authenticate,limit,requireJson,body,self);
}
