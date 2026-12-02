import { SchedulingPatientError, type SchedulingPatientUseCase } from '../../../application/usecases/scheduling-patient.use-case.js';
import { Router, json, type ErrorRequestHandler } from 'express';
import { timingSafeEqual } from 'node:crypto';
import { SchedulingDirectoryError, type SchedulingPractitionerUseCase } from '../../../application/usecases/scheduling-practitioner.use-case.js';
import { AccessAuthenticationError } from '../../../application/errors/access-authentication.error.js';
import { PermissionDeniedError } from '../../../application/errors/permission-denied.error.js';
export function createS2SchedulingDirectoryRouter(useCase: SchedulingPractitionerUseCase, secret: string, patients: SchedulingPatientUseCase) {
  if (!/^[a-f0-9]{64}$/i.test(secret)) throw new Error('IAM_S2_SHARED_KEY phải có 64 ký tự hex');
  const key = Buffer.from(secret,'hex'), router = Router();
  router.use((_req,res,next)=>{res.set('Cache-Control','no-store');next();});
  const register = (path: string, execute: (token: string, body: unknown) => Promise<unknown>) => router.post(path,(req,res,next)=>{
    const provided = req.get('x-shms-service-key');
    if (!provided || !/^[a-f0-9]{64}$/i.test(provided) || !timingSafeEqual(Buffer.from(provided,'hex'),key)) {res.status(401).json({error:{code:'INTERNAL_CALLER_UNAUTHORIZED'}});return;}
    if (!req.is('application/json')) {res.status(415).json({error:{code:'UNSUPPORTED_MEDIA_TYPE'}});return;}
    if (req.body !== undefined || req.readableEnded) {next(new Error('Mount internal scheduling router trước parser JSON toàn app'));return;}
    next();
  },json({limit:'2kb',inflate:false,strict:true}),async(req,res)=>{
    const token = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i.exec(req.get('authorization') ?? '')?.[1];
    if (!token || token.length>8192) throw new AccessAuthenticationError('AUTHENTICATION_REQUIRED');
    res.json({data:await execute(token,req.body)});
  });
  register('/practitioners', (token, body) => useCase.execute(token, body));
  register('/patients/check', (token, body) => patients.execute(token, body));
  register('/patients/appointment-search', (token, body) => patients.searchForAppointments(token, body));
  const errors: ErrorRequestHandler = (e: unknown,_req,res,next)=>{
    if (res.headersSent) {next(e);return;}
    if (e instanceof AccessAuthenticationError) {res.status(401).json({error:{code:e.code,message:e.message}});return;}
    if (e instanceof PermissionDeniedError) {res.status(403).json({error:{code:'FORBIDDEN',message:e.message}});return;}
    if (e instanceof SchedulingPatientError) {res.status(e.code === 'PATIENT_NOT_ELIGIBLE' ? 422 : 400).json({error:{code:e.code,message:e.message}});return;}
    if (e instanceof SchedulingDirectoryError) {res.status(e.code === 'PRACTITIONER_NOT_ELIGIBLE' ? 422 : 400).json({error:{code:e.code,message:e.message}});return;}
    const type = e && typeof e === 'object' && 'type' in e ? e.type : null;
    if (type === 'entity.too.large' || type === 'entity.parse.failed' || type === 'encoding.unsupported' || type === 'charset.unsupported') {
      res.status(type === 'entity.too.large' ? 413 : type === 'entity.parse.failed' ? 400 : 415).json({error:{code:'INVALID_INTERNAL_BODY'}});return;
    }
    console.error('S2_DIRECTORY_FAILED',{errorName:e instanceof Error ? e.name : 'UnknownError'});
    res.status(503).json({error:{code:'IAM_UNAVAILABLE',message:'Chưa thể lấy dữ liệu bác sĩ'}});
  };
  router.use(errors);return router;
}
