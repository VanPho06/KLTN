import { Router,json,type Request,type RequestHandler,type ErrorRequestHandler } from 'express';
import type { ReceptionUseCases } from '../../application/usecases/reception.use-cases.js';
import { CatalogError } from '../../application/errors/catalog.error.js';
import { ScheduleRuleError } from '../../domain/scheduling/doctor-schedule.js';
import { SlotRuleError } from '../../domain/scheduling/appointment-slot.js';
import { catalogErrorHandler } from './catalog-error.middleware.js';
function bearer(req:Request){
  const token=/^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i.exec(req.get('authorization')??'')?.[1];
  if(!token||token.length>8192)throw new CatalogError('AUTHENTICATION_REQUIRED','Vui lòng gửi access token');return token;
}
const requireJson:RequestHandler=(req,res,next)=>{
  bearer(req);
  if(Object.keys(req.query).length)throw new CatalogError('INVALID_QUERY','Check-in không nhận query');
  if(!req.is('application/json')){res.status(415).json({error:{code:'UNSUPPORTED_MEDIA_TYPE',message:'Yêu cầu application/json'}});return;}
  if(req.body!==undefined||req.readableEnded){res.status(500).json({error:{code:'HTTP_CONFIGURATION_ERROR',message:'Mount reception router trước JSON parser toàn app'}});return;}
  next();
};
export function createReceptionRouter(useCases:ReceptionUseCases){
  const router=Router();
  router.post('/appointments/:id/check-in',requireJson,json({limit:'2kb',inflate:false,strict:true}),async(req,res)=>{
    const r=await useCases.checkIn(bearer(req),req.params.id,req.body,req.get('idempotency-key'),res.locals.correlationId);
    res.location(`/access/reception/visits/${r.summary.visitId}`).status(r.replayed?200:201).json({data:r.summary,replayed:r.replayed});
  });
  router.post('/visits/:id/cancel',requireJson,json({limit:'4kb',inflate:false,strict:true}),async(req,res)=>{res.set('Cache-Control','no-store');res.json({data:await useCases.cancelVisit(bearer(req),req.params.id,req.body,res.locals.correlationId)});});
  router.get('/visits/by-appointment/:id',async(req,res)=>{res.json({data:await useCases.byAppointment(bearer(req),req.params.id,req.query)});});
  router.get('/visits/:id/completion-readiness',async(req,res)=>{res.json({data:await useCases.completionReadiness(bearer(req),req.params.id,req.query)});});
  router.get('/visits/:id/completion-evidence',async(req,res)=>{res.set('Cache-Control','no-store');res.json({data:await useCases.completionEvidence(bearer(req),req.params.id,req.query)});});
  router.post('/visits/:id/close',requireJson,json({limit:'2kb',inflate:false,strict:true}),async(req,res)=>{res.set('Cache-Control','no-store');res.json({data:await useCases.closeVisit(bearer(req),req.params.id,req.body,res.locals.correlationId)});});
  router.post('/visits/display-references',requireJson,json({limit:'4kb',inflate:false,strict:true}),async(req,res)=>{res.set('Cache-Control','no-store');res.json({data:await useCases.displayReferences(bearer(req),req.body)});});
  router.get('/visits/:id',async(req,res)=>{res.json({data:await useCases.detail(bearer(req),req.params.id,req.query)});});
  router.get('/visits',async(req,res)=>{const r=await useCases.list(bearer(req),req.query);res.json({data:r.items,timeZone:r.timeZone,pagination:{page:r.page,limit:r.limit,hasMore:r.hasMore}});});
  const ruleErrors:ErrorRequestHandler=(e:unknown,_req,res,next)=>{
    if(res.headersSent){next(e);return;}
    if(e instanceof ScheduleRuleError||e instanceof SlotRuleError){res.status(400).json({error:{code:'INVALID_INPUT',message:e.message}});return;}
    if(e&&typeof e==='object'&&'type' in e&&e.type==='entity.too.large'){res.status(413).json({error:{code:'PAYLOAD_TOO_LARGE',message:'Body vượt giới hạn 2kb'}});return;}
    next(e);
  };
  router.use(ruleErrors,catalogErrorHandler);return router;
}
