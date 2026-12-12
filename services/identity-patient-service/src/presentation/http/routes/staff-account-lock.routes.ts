import {json,type Router,type RequestHandler} from 'express';
import {rateLimit} from 'express-rate-limit';
import {z} from 'zod';
import {PermissionDeniedError} from '../../../application/errors/permission-denied.error.js';
import {lockReasonValid,lockVersionValid,type LockAction} from '../../../domain/authorization/staff-account-lock.policy.js';
import {MongoStaffAccountLockRepository,AccountLockError} from '../../../infrastructure/database/mongoose/repositories/mongo-staff-account-lock.repository.js';
import {createRequireFacilityPermissionMiddleware} from '../middlewares/require-facility-permission.middleware.js';
import type {AuthenticatedRequestHandler} from '../types/authenticated-request-handler.js';
import type {FacilityAuthorizedRequestHandler} from '../types/facility-authorized-request-handler.js';
import type {RoleCatalogRouteUseCases} from './register-role-catalog.route.js';
const id=z.string().regex(/^[a-f0-9]{24}$/);
const changeBody=z.strictObject({expectedTokenVersion:z.number().refine(lockVersionValid),reason:z.string().refine(lockReasonValid)});
const requireJson:RequestHandler=(q,r,n)=>{if(!q.is('application/json')){r.status(415).json({error:{code:'UNSUPPORTED_MEDIA_TYPE',message:'Yêu cầu application/json'}});return;}n();};
const invalid=()=>new AccountLockError(400,'INVALID_ACCOUNT_LOCK_INPUT','ID, phiên bản hoặc lý do không hợp lệ.');
export function registerStaffAccountLockRoutes(router:Router,authenticate:AuthenticatedRequestHandler,deps:RoleCatalogRouteUseCases){
  const repo=new MongoStaffAccountLockRepository();
  const permission=(p:'iam.staff.read'|'iam.staff.lock'|'iam.staff.unlock')=>createRequireFacilityPermissionMiddleware(p,deps.resolveStaffFacilityScopeUseCase,deps.requireStaffPermissionUseCase);
  const readLimit=rateLimit({windowMs:60000,limit:60,standardHeaders:'draft-8',legacyHeaders:false});
  const writeLimit=rateLimit({windowMs:60000,limit:20,standardHeaders:'draft-8',legacyHeaders:false,message:{error:{code:'TOO_MANY_REQUESTS',message:'Quá nhiều yêu cầu, vui lòng thử lại sau.'}}});
  const handler=(action:LockAction|'READ'):FacilityAuthorizedRequestHandler=>async(q,r,n)=>{
    try{
      const a=r.locals.authenticatedAccount,s=r.locals.authorizedFacility,p=action==='READ'?'iam.staff.read':action==='LOCK'?'iam.staff.lock':'iam.staff.unlock';
      if(!a||!s||a.accountType!=='STAFF'||!a.staffId||a.accountId!==s.accountId||s.scope.type!=='FACILITY'||s.scope.jobType!=='ADMIN'||s.permission!==p)throw new PermissionDeniedError();
      const parsed=id.safeParse(q.params.staffId);if(!parsed.success||Object.keys(q.query).length)throw invalid();
      const actor={accountId:a.accountId,staffId:a.staffId,facilityId:s.scope.facilityId};
      if(action==='READ'){r.json({data:await repo.read(actor,parsed.data)});return;}
      const b=changeBody.safeParse(q.body);if(!b.success)throw invalid();
      r.json({data:await repo.change(actor,parsed.data,action,b.data.expectedTokenVersion,b.data.reason.trim())});
    }catch(e){if(e instanceof AccountLockError){r.status(e.status).json({error:{code:e.code,message:e.message}});return;}n(e);}
  };
  const body=json({limit:'4kb',strict:true,inflate:false});
  router.get('/staff/:staffId/account-lock',authenticate,permission('iam.staff.read'),readLimit,handler('READ'));
  router.post('/staff/:staffId/lock',authenticate,permission('iam.staff.lock'),writeLimit,requireJson,body,handler('LOCK'));
  router.post('/staff/:staffId/unlock',authenticate,permission('iam.staff.unlock'),writeLimit,requireJson,body,handler('UNLOCK'));
}
