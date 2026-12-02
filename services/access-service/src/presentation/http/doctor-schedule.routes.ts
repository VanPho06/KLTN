import { Router, json, type Request, type RequestHandler, type ErrorRequestHandler } from 'express';
import type { DoctorScheduleUseCases } from '../../application/usecases/doctor-schedule.use-cases.js';
import { CatalogError } from '../../application/errors/catalog.error.js';
import { ScheduleRuleError } from '../../domain/scheduling/doctor-schedule.js';
import { catalogErrorHandler } from './catalog-error.middleware.js';
function bearer(req: Request): string {
  const token = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i.exec(req.get('authorization') ?? '')?.[1];
  if (!token || token.length>8192) throw new CatalogError('AUTHENTICATION_REQUIRED','Vui lòng gửi access token');
  return token;
}
const requireJson: RequestHandler = (req,res,next)=>{
  bearer(req);
  if (Object.keys(req.query).length) throw new CatalogError('INVALID_QUERY','Endpoint ghi không nhận query');
  if (!req.is('application/json')) {res.status(415).json({error:{code:'UNSUPPORTED_MEDIA_TYPE',message:'Yêu cầu application/json'}});return;}
  if (req.body !== undefined || req.readableEnded) {res.status(500).json({error:{code:'HTTP_CONFIGURATION_ERROR',message:'Mount scheduling router trước parser JSON toàn app'}});return;}
  next();
};
export function createDoctorScheduleRouter(useCases: DoctorScheduleUseCases) {
  const router = Router(), parse = json({limit:'64kb',inflate:false,strict:true});
  router.get('/practitioners',async(req,res)=>{
    const p = await useCases.listPractitioners(bearer(req),req.query);
    
    res.json({data:p.items,pagination:{page:p.page,limit:p.limit,hasMore:p.hasMore}});
  });
  router.get('/schedules',async(req,res)=>{
    const p = await useCases.list(bearer(req),req.query);
    res.json({data:p.items,pagination:{page:p.page,limit:p.limit,hasMore:p.hasMore}});
  });
  router.get('/schedules/:id/preview',async(req,res)=>{res.json({data:await useCases.preview(bearer(req),req.params.id,req.query)});});
  router.get('/schedules/:id',async(req,res)=>{res.json({data:await useCases.detail(bearer(req),req.params.id,req.query)});});
  // POST only to carry configuration JSON; this endpoint does not write data.
  router.post('/schedules/review',requireJson,parse,async(req,res)=>{
    res.set('Cache-Control','no-store');
    res.json({data:await useCases.review(bearer(req),req.body)});
  });
  router.post('/schedules',requireJson,parse,async(req,res)=>{
    const r = await useCases.create(bearer(req),req.body,res.locals.correlationId);
    res.location(`/access/scheduling/schedules/${r.item.id}`).status(201).json({data:r.item,changed:r.changed});
  });
  router.patch('/schedules/:id',requireJson,parse,async(req,res)=>{
    const r = await useCases.update(bearer(req),req.params.id,req.body,res.locals.correlationId);
    res.json({data:r.item,changed:r.changed});
  });
  for (const [path,action] of [['publish','PUBLISH'],['suspend','SUSPEND'],['expire','EXPIRE']] as const) {
    router.post(`/schedules/:id/${path}`,requireJson,parse,async(req,res)=>{
      const r = await useCases.action(action,bearer(req),req.params.id,req.body,res.locals.correlationId);
      res.json({data:r.item,changed:r.changed});
    });
  }
  const rules: ErrorRequestHandler = (e: unknown,_req,res,next)=>{
    if (res.headersSent) {next(e);return;}
    if (e instanceof ScheduleRuleError) {res.status(400).json({error:{code:'INVALID_SCHEDULE',message:e.message},correlationId:res.locals.correlationId});return;}
    if (e && typeof e === 'object' && 'type' in e && e.type === 'entity.too.large') {res.status(413).json({error:{code:'PAYLOAD_TOO_LARGE',message:'Body vượt giới hạn 64kb'}});return;}
    next(e);
  };
  router.use(rules,catalogErrorHandler);return router;
}
