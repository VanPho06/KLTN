import { Router, json, type Request, type RequestHandler, type ErrorRequestHandler } from 'express';
import type { AppointmentSlotUseCases } from '../../application/usecases/appointment-slot.use-cases.js';
import { CatalogError } from '../../application/errors/catalog.error.js';
import { SlotRuleError } from '../../domain/scheduling/appointment-slot.js';
import { ScheduleRuleError } from '../../domain/scheduling/doctor-schedule.js';
import { catalogErrorHandler } from './catalog-error.middleware.js';
function bearer(req:Request):string {
  const token=/^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i.exec(req.get('authorization')??'')?.[1];
  if(!token||token.length>8192)throw new CatalogError('AUTHENTICATION_REQUIRED','Vui lòng gửi access token');return token;
}
const requireJson:RequestHandler=(req,res,next)=>{
  bearer(req);
  if(Object.keys(req.query).length)throw new CatalogError('INVALID_QUERY','Endpoint ghi không nhận query');
  if(!req.is('application/json')){res.status(415).json({error:{code:'UNSUPPORTED_MEDIA_TYPE',message:'Yêu cầu application/json'}});return;}
  if(req.body!==undefined||req.readableEnded){res.status(500).json({error:{code:'HTTP_CONFIGURATION_ERROR',message:'Mount slot router trước JSON parser toàn app'}});return;}
  next();
};
export function createAppointmentSlotRouter(useCases:AppointmentSlotUseCases) {
  const router=Router(),parse=json({limit:'2kb',inflate:false,strict:true});
  router.get('/schedules/:id/slot-preview',async(req,res)=>{res.json({data:await useCases.preview(bearer(req),req.params.id,req.query)});});
  router.post('/schedules/:id/slots/generate',requireJson,parse,async(req,res)=>{
    const r=await useCases.generate(bearer(req),req.params.id,req.body,req.get('idempotency-key'),res.locals.correlationId);
    res.status(200).json({data:r.summary,replayed:r.replayed});
  });
  router.get('/slots',async(req,res)=>{
    const p=await useCases.list(bearer(req),req.query);res.json({data:p.items,timeZone:p.timeZone,pagination:{page:p.page,limit:p.limit,hasMore:p.hasMore}});
  });
  router.get('/slots/:id',async(req,res)=>{const r=await useCases.detail(bearer(req),req.params.id,req.query);res.json({data:r.item,timeZone:r.timeZone});});
  for(const [path,action] of [['block','BLOCK'],['unblock','UNBLOCK'],['close','CLOSE']] as const){
    router.post(`/slots/:id/${path}`,requireJson,parse,async(req,res)=>{
      const r=await useCases.setStatus(action,bearer(req),req.params.id,req.body,res.locals.correlationId);res.json({data:r.item,changed:r.changed});
    });
  }
  const errors:ErrorRequestHandler=(error:unknown,_req,res,next)=>{
    if(res.headersSent){next(error);return;}
    if(error instanceof SlotRuleError||error instanceof ScheduleRuleError){res.status(400).json({error:{code:'INVALID_SLOT_INPUT',message:error.message},correlationId:res.locals.correlationId});return;}
    if(error&&typeof error==='object'&&'type' in error&&error.type==='entity.too.large'){res.status(413).json({error:{code:'PAYLOAD_TOO_LARGE',message:'Body vượt giới hạn 2kb'}});return;}
    next(error);
  };
  router.use(errors,catalogErrorHandler);return router;
}
