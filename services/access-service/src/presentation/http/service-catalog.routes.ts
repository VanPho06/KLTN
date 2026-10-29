import { Router, json, type Request, type RequestHandler } from 'express';
import type { ServiceCatalogUseCases } from '../../application/usecases/service-catalog.use-cases.js';
import { CatalogError } from '../../application/errors/catalog.error.js';
import { catalogErrorHandler } from './catalog-error.middleware.js';
function bearer(req:Request):string {
  const match = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i.exec(req.get('authorization') ?? '');
  if (!match?.[1] || match[1].length > 8192) throw new CatalogError('AUTHENTICATION_REQUIRED','Vui lòng gửi access token');
  return match[1];
}
const requireJson:RequestHandler = (req,res,next)=>{
  bearer(req);
  if (Object.keys(req.query).length) throw new CatalogError('INVALID_QUERY','Endpoint ghi không nhận query');
  if (!req.is('application/json')) {res.status(415).json({error:{code:'UNSUPPORTED_MEDIA_TYPE',message:'Yêu cầu phải dùng application/json'}});return;}
  if (req.body !== undefined || req.readableEnded) {
    console.error('SERVICE_CATALOG_JSON_PARSER_ORDER_INVALID');
    res.status(500).json({error:{code:'HTTP_CONFIGURATION_ERROR',message:'Cấu hình parser danh mục chưa đúng'}});return;
  }
  next();
};
export function createServiceCatalogRouter(useCases:ServiceCatalogUseCases) {
  const router = Router(), parse = json({limit:'8kb',inflate:false,strict:true});
  router.get('/',async(req,res)=>{
    const result = await useCases.list(bearer(req),req.query);
    res.json({data:result.items,pagination:{page:result.page,limit:result.limit,hasMore:result.hasMore}});
  });
  router.get('/:id',async(req,res)=>{res.json({data:await useCases.detail(bearer(req),req.params.id,req.query)});});
  router.post('/',requireJson,parse,async(req,res)=>{
    const result = await useCases.create(bearer(req),req.body,res.locals.correlationId);
    res.location(`/access/catalog/services/${result.item.id}`).status(201).json({data:result.item,changed:result.changed});
  });
  router.patch('/:id',requireJson,parse,async(req,res)=>{
    const result = await useCases.update(bearer(req),req.params.id,req.body,res.locals.correlationId);
    res.json({data:result.item,changed:result.changed});
  });
  router.patch('/:id/status',requireJson,parse,async(req,res)=>{
    const result = await useCases.setStatus(bearer(req),req.params.id,req.body,res.locals.correlationId);
    res.json({data:result.item,changed:result.changed});
  });
  router.use(catalogErrorHandler);
  return router;
}
