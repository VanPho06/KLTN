import { timingSafeEqual } from 'node:crypto';
import { Router,json,type Request,type RequestHandler,type ErrorRequestHandler } from 'express';
import type { QueueUseCases } from '../../application/usecases/queue.use-cases.js';
import type { QueueAction } from '../../domain/queue/queue-entry.js';
import { CatalogError } from '../../application/errors/catalog.error.js';
import { catalogErrorHandler } from './catalog-error.middleware.js';
function bearer(req:Request){
  const token=/^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i.exec(req.get('authorization')??'')?.[1];
  if(!token||token.length>8192)throw new CatalogError('AUTHENTICATION_REQUIRED','Vui lòng gửi access token');return token;
}
const requireJson:RequestHandler=(req,res,next)=>{
  bearer(req);if(Object.keys(req.query).length)throw new CatalogError('INVALID_QUERY','Thao tác hàng đợi không nhận query');
  if(!req.is('application/json')){res.status(415).json({error:{code:'UNSUPPORTED_MEDIA_TYPE',message:'Yêu cầu application/json'}});return;}
  if(req.body!==undefined||req.readableEnded){res.status(500).json({error:{code:'HTTP_CONFIGURATION_ERROR',message:'Mount queue router trước parser JSON toàn app'}});return;}next();
};
// Only mounted under /internal/s3/queue; Gateway must not expose internal routes.
export function createClinicalQueueRouter(useCases:QueueUseCases,secret:string){
  const router=Router();
  const guard:RequestHandler=(req,res,next)=>{
    const provided=req.get('x-shms-service-key')??'';
    if(!/^[a-f0-9]{64}$/i.test(secret)||! /^[a-f0-9]{64}$/i.test(provided)||!timingSafeEqual(Buffer.from(secret,'hex'),Buffer.from(provided,'hex'))){res.status(401).json({error:{code:'INTERNAL_CALLER_UNAUTHORIZED',message:'Service không được phép'}});return;}
    next();
  };
  for(const [path,action] of [['pause','PAUSE_FOR_RESULTS'],['resume','RESUME_AFTER_RESULTS']] as const){
    router.get('/authorize/'+path,guard,async(req,res)=>{if(Object.keys(req.query).length)throw new CatalogError('INVALID_QUERY','Không nhận query');res.json({data:await useCases.authorizeClinicalWorkflow(bearer(req),action)});});
    router.post('/visits/:id/'+path,guard,requireJson,json({limit:'2kb',inflate:false,strict:true}),async(req,res)=>{
      const r=await useCases.mutate(bearer(req),action,req.params.id,req.body,req.get('idempotency-key'),res.locals.correlationId);
      res.json({data:r.summary,replayed:r.replayed});
    });
  }
  router.use(catalogErrorHandler);return router;
}
export function createQueueRouter(useCases:QueueUseCases){
  const router=Router();
  const route=(path:string,action:QueueAction)=>router.post(path,requireJson,json({limit:'2kb',inflate:false,strict:true}),async(req,res)=>{
    const r=await useCases.mutate(bearer(req),action,req.params.id,req.body,req.get('idempotency-key'),res.locals.correlationId);
    res.location(`/access/queue/entries/${r.summary.entry.id}`).status(action==='ENQUEUE'&&!r.replayed?201:200).json({data:r.summary,replayed:r.replayed});
  });
  route('/visits/:id/enqueue','ENQUEUE');
  route('/rooms/:id/call-next','CALL_NEXT');
  route('/entries/:id/recall','RECALL');
  route('/entries/:id/mark-absent','MARK_ABSENT');
  route('/entries/:id/start-service','START_SERVICE');
  route('/entries/:id/complete-service','COMPLETE_SERVICE');
  router.get('/overview',async(req,res)=>{res.set('Cache-Control','no-store');res.json({data:await useCases.overview(bearer(req),req.query)});});
  router.get('/entries/:id',async(req,res)=>res.json({data:await useCases.detail(bearer(req),req.params.id,req.query)}));
  for(const [path,kind] of [['/rooms/:id/entries','room'],['/visits/:id/entries','visit'],['/entries/:id/events','events']] as const){
    router.get(path,async(req,res)=>{const r=await useCases.list(bearer(req),kind,req.params.id,req.query);res.json({data:r.items,pagination:{page:r.page,limit:r.limit,hasMore:r.hasMore}});});
  }
  const parserErrors:ErrorRequestHandler=(e:unknown,_req,res,next)=>{
    if(!res.headersSent&&e&&typeof e==='object'&&'type'in e&&e.type==='entity.too.large'){res.status(413).json({error:{code:'PAYLOAD_TOO_LARGE',message:'Body vượt 2kb'}});return;}next(e);
  };
  router.use(parserErrors,catalogErrorHandler);return router;
}
// SHMS Clinical Pause Resume patch: v1
