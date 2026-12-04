import { z } from 'zod';
import { PermissionDeniedError } from '../../../application/errors/permission-denied.error.js';
import { StaffProfileError,type ManageStaffProfileUseCase } from '../../../application/usecases/manage-staff-profile.use-case.js';
import type { StaffAccountRequestHandler } from '../types/staff-account-request-handler.js';
const id=z.string().regex(/^[a-f0-9]{24}$/i).transform(v=>v.toLowerCase());
const patch=z.strictObject({expectedVersion:z.number().int().min(0).max(2147483646),fullName:z.string().min(1).max(200),departmentId:id.nullable(),specialtyIds:z.array(id).max(20),licenseNo:z.string().max(100).nullable(),reason:z.string().min(1).max(500)});
export function staffProfileHandler(useCase:ManageStaffProfileUseCase,write:boolean):StaffAccountRequestHandler{return async(req,res,next)=>{
 try{
   const auth=res.locals.authorizedFacility,account=res.locals.authenticatedAccount,correlationId=res.locals.staffCreateRequestId;
   if(!auth||!account||auth.permission!=='iam.staff.create'||auth.accountId!==account.accountId||auth.scope.type!=='FACILITY'||!correlationId)throw new PermissionDeniedError();
   const staffId=id.safeParse(req.params.staffId);
   if(!staffId.success||Object.keys(req.query).length){res.status(400).json({error:{code:'INVALID_STAFF_PROFILE',message:'ID hoặc tham số hồ sơ không hợp lệ'}});return;}
   if(!write){res.json({data:await useCase.read(auth.scope.facilityId,staffId.data)});return;}
   const parsed=patch.safeParse(req.body);
   if(!parsed.success){res.status(400).json({error:{code:'INVALID_STAFF_PROFILE',message:'Hồ sơ hoặc phiên bản không hợp lệ'}});return;}
   res.json({data:await useCase.update({accountId:account.accountId,facilityId:auth.scope.facilityId,authorizationHeader:req.get('authorization'),correlationId},staffId.data,parsed.data)});
 }catch(error){if(error instanceof StaffProfileError){res.status(error.status).json({error:{code:error.code,message:error.message}});return;}next(error);}
};}
