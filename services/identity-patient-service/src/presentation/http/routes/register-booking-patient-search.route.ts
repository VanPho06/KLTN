import { json, type Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import mongoose from 'mongoose';
import { createRequireFacilityPermissionMiddleware } from '../middlewares/require-facility-permission.middleware.js';
import type { AuthenticatedRequestHandler } from '../types/authenticated-request-handler.js';
import type { FacilityAuthorizedRequestHandler } from '../types/facility-authorized-request-handler.js';
import type { RoleCatalogRouteUseCases } from './register-role-catalog.route.js';
import { parseBookingPatientSearch } from '../../../application/usecases/booking-patient-search-query.js';
import { MongoBookingPatientSearchRepository } from '../../../infrastructure/database/mongoose/repositories/mongo-booking-patient-search.repository.js';

export function registerBookingPatientSearchRoute(router:Router, authenticate:AuthenticatedRequestHandler, useCases:RoleCatalogRouteUseCases) {
  const requireBooking=createRequireFacilityPermissionMiddleware('apt.appointment.create',useCases.resolveStaffFacilityScopeUseCase,useCases.requireStaffPermissionUseCase);
  const repository=new MongoBookingPatientSearchRepository(mongoose.connection);
  // Independent limiter: does not consume the login quota.
  const limiter=rateLimit({windowMs:60_000,limit:60,standardHeaders:'draft-8',legacyHeaders:false,message:{error:{code:'TOO_MANY_REQUESTS',message:'Tìm kiếm quá nhiều lần. Vui lòng thử lại sau.'}}});
  const handler:FacilityAuthorizedRequestHandler=async(req,res,next)=>{
    const auth=res.locals.authorizedFacility;
    if (!auth || auth.permission!=='apt.appointment.create' || auth.scope.type!=='FACILITY' || auth.accountId!==res.locals.authenticatedAccount?.accountId) {res.status(403).json({error:{code:'FORBIDDEN',message:'Không có quyền tìm bệnh nhân'}});return;}
    const query=parseBookingPatientSearch(req.body);
    if (!query || Object.keys(req.query).length) {res.status(400).json({error:{code:'INVALID_PATIENT_SEARCH',message:'Nhập họ tên, số điện thoại, mã hoặc ID bệnh nhân (2–100 ký tự).'}});return;}
    try {res.json({data:await repository.search(auth.scope.facilityId,query)});}catch(error){next(error);}
  };
  router.post('/patients/search',authenticate,requireBooking,limiter,(req,res,next)=>{
    if (!req.is('application/json')) {res.status(415).json({error:{code:'UNSUPPORTED_MEDIA_TYPE',message:'Yêu cầu JSON'}});return;}next();
  },json({limit:'2kb',inflate:false,strict:true}),handler);
}
