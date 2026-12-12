import {json,type Router,type RequestHandler} from 'express';
import {rateLimit} from 'express-rate-limit';
import {PermissionDeniedError} from '../../../application/errors/permission-denied.error.js';
import {isPermissionCode,type PermissionCode} from '../../../domain/authorization/permission-registry.js';
import {idText,reasonText,validVersion} from '../../../domain/authorization/admin-role-assignment.policy.js';
import {MongoAdminRoleAssignmentRepository,AdminRoleError,type Actor} from '../../../infrastructure/database/mongoose/repositories/mongo-admin-role-assignment.repository.js';
import {createRequireFacilityPermissionMiddleware} from '../middlewares/require-facility-permission.middleware.js';
import type {AuthenticatedRequestHandler} from '../types/authenticated-request-handler.js';
import type {FacilityAuthorizedRequestHandler,FacilityAuthorizationLocals} from '../types/facility-authorized-request-handler.js';
import type {RoleCatalogRouteUseCases} from './register-role-catalog.route.js';
function actor(locals:FacilityAuthorizationLocals,p:PermissionCode):Actor{
 const a=locals.authenticatedAccount,s=locals.authorizedFacility;
 if(!a||!s||a.accountType!=='STAFF'||!a.staffId||a.accountId!==s.accountId||s.permission!==p||s.scope.type!=='FACILITY'||s.scope.jobType!=='ADMIN')throw new PermissionDeniedError();
 return {accountId:a.accountId,staffId:a.staffId,facilityId:s.scope.facilityId};
}
function obj(v:unknown,keys:string[]):Record<string,unknown>{if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).length!==keys.length||!keys.every(k=>Object.hasOwn(v,k)))throw new AdminRoleError(400,'INVALID_INPUT','Dữ liệu phân quyền không hợp lệ.');return v as Record<string,unknown>;}
const bad=()=>new AdminRoleError(400,'INVALID_INPUT','ID, phiên bản hoặc lý do không hợp lệ.');
const requireJson:RequestHandler=(q,r,n)=>{if(!q.is('application/json')){r.status(415).json({error:{code:'UNSUPPORTED_MEDIA_TYPE',message:'Yêu cầu application/json'}});return;}n();};
export function registerAdminRoleAssignmentRoutes(router:Router,authenticate:AuthenticatedRequestHandler,deps:RoleCatalogRouteUseCases){
 const repo=new MongoAdminRoleAssignmentRepository();
 const permission=(p:PermissionCode)=>createRequireFacilityPermissionMiddleware(p,deps.resolveStaffFacilityScopeUseCase,deps.requireStaffPermissionUseCase);
 const readLimit=rateLimit({windowMs:60000,limit:60,standardHeaders:'draft-8',legacyHeaders:false});
 const writeLimit=rateLimit({windowMs:60000,limit:30,standardHeaders:'draft-8',legacyHeaders:false});
 const handler=(kind:'read'|'grant'|'revoke',p:PermissionCode):FacilityAuthorizedRequestHandler=>async(q,r,n)=>{
  try{
   const a=actor(r.locals,p),staffId=q.params.staffId;if(!idText(staffId)||Object.keys(q.query).length)throw bad();
   if(kind==='read'){r.json({data:await repo.read(a,staffId)});return;}
   if(kind==='grant'){
    const b=obj(q.body,['roleId','departmentId','expectedRoleVersion','reason']),reason=reasonText(b.reason),roleId=b.roleId,departmentId=b.departmentId,expectedRoleVersion=b.expectedRoleVersion;
    if(!idText(roleId)||(departmentId!==null&&!idText(departmentId))||!validVersion(expectedRoleVersion)||!reason)throw bad();
    r.json({data:await repo.grant(a,staffId,{roleId,departmentId,expectedRoleVersion,reason},q.get('authorization'))});return;
   }
   const b=obj(q.body,['expectedVersion','reason']),reason=reasonText(b.reason),assignmentId=q.params.assignmentId,expectedVersion=b.expectedVersion;
   if(!idText(assignmentId)||!validVersion(expectedVersion)||!reason)throw bad();
   r.json({data:await repo.revoke(a,staffId,assignmentId,{expectedVersion,reason})});
  }catch(e){if(e instanceof AdminRoleError){r.status(e.status).json({error:{code:e.code,message:e.message}});return;}if(e&&typeof e==='object'&&'code'in e&&e.code===11000){r.status(409).json({error:{code:'ASSIGNMENT_CONFLICT',message:'Vai trò đã thay đổi. Tải lại để đối soát.'}});return;}n(e);}
 };
 const roleHandler=(write:boolean):FacilityAuthorizedRequestHandler=>async(q,r,n)=>{
  try{const a=actor(r.locals,write?'iam.role.manage':'iam.role.read'),roleId=q.params.roleId;if(!idText(roleId)||Object.keys(q.query).length)throw bad();
   if(!write){r.json({data:await repo.rolePermissions(a,roleId)});return;}
   const b=obj(q.body,['expectedVersion','permissions','reason']),v=b.expectedVersion,reason=reasonText(b.reason),ps=b.permissions;
   if(!validVersion(v)||!reason||!Array.isArray(ps)||ps.length<1||ps.length>250||!ps.every(isPermissionCode)||new Set(ps).size!==ps.length)throw bad();
   r.json({data:await repo.updateRolePermissions(a,roleId,{expectedVersion:v,permissions:ps,reason})});
  }catch(e){if(e instanceof AdminRoleError){r.status(e.status).json({error:{code:e.code,message:e.message}});return;}n(e);}
 };
 router.get('/roles/:roleId/permissions',authenticate,permission('iam.role.read'),readLimit,roleHandler(false));
 router.patch('/roles/:roleId/permissions',authenticate,permission('iam.role.manage'),writeLimit,requireJson,json({limit:'16kb',strict:true,inflate:false}),roleHandler(true));
 router.get('/staff/:staffId/role-assignments',authenticate,permission('iam.role.read'),readLimit,handler('read','iam.role.read'));
 router.post('/staff/:staffId/role-assignments',authenticate,permission('iam.role.assign'),writeLimit,requireJson,json({limit:'4kb',strict:true,inflate:false}),handler('grant','iam.role.assign'));
 router.post('/staff/:staffId/role-assignments/:assignmentId/revoke',authenticate,permission('iam.role.revoke'),writeLimit,requireJson,json({limit:'4kb',strict:true,inflate:false}),handler('revoke','iam.role.revoke'));
}
