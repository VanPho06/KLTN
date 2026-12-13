import express,{type Request,type Response,type NextFunction,type RequestHandler} from 'express';
import {randomUUID,timingSafeEqual} from 'node:crypto';
import type {AuthorizationPort} from '../../application/ports/auth.port.js';
import type {AttachmentRepository} from '../../application/ports/repositories.js';
import type {ConfigurationUseCases} from '../../application/usecases/configuration.use-cases.js';
import type {DiagnosticOrderUseCases} from '../../application/usecases/order.use-cases.js';
import type {DiagnosticTaskUseCases} from '../../application/usecases/task.use-cases.js';
import type {DiagnosticResultUseCases} from '../../application/usecases/result.use-cases.js';
import type {ConfirmBillingPaymentUseCase} from '../../application/usecases/billing.use-case.js';
import type {ReadDiagnosticEvidenceUseCase} from '../../application/usecases/evidence.use-case.js';
import type {Actor, Permission} from '../../application/dto/actor.dto.js';
import {identifier} from '../../domain/policies.js';
import {DiagnosticError} from '../../domain/errors.js';
import {registerVisitCompletionEvidence} from './visit-completion-evidence.http.js';
import type {DiagnosticsDashboardUseCase} from '../../application/usecases/diagnostics-dashboard.use-case.js';
import {createPatientHistoryModule} from '../../main/create-patient-history-module.js';
import {db as cancellationDb,transaction as cancellationTransaction} from '../../infrastructure/database/mongodb/connection.js';
import {registerVisitCancellationRoute,handleVisitCancellation} from '../../infrastructure/visit-cancellation.js';
import {readDiagnosticsCompletionEvidence} from './visit-completion-evidence.read.js';
import {diagnosticDisplayReferences} from '../../infrastructure/database/mongodb/repositories/display-references.read.js';
function bearer(req:Request){const token=/^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i.exec(req.get('authorization')??'')?.[1];
 if(!token||token.length>8192)throw new DiagnosticError('AUTHENTICATION_REQUIRED','Thiếu access token',401);return token;}
function keyMatches(value:string|undefined,provided:string|undefined){return !!value&&!!provided&&/^[a-f0-9]{64}$/i.test(value)&&/^[a-f0-9]{64}$/i.test(provided)&&timingSafeEqual(Buffer.from(value,'hex'),Buffer.from(provided,'hex'));}
type Handler=(req:Request,actor:Actor,token:string)=>Promise<unknown>;
export interface HttpDependencies {
 auth:AuthorizationPort; configs:ConfigurationUseCases;orders:DiagnosticOrderUseCases;
 tasks:DiagnosticTaskUseCases;results:DiagnosticResultUseCases;
 billing:ConfirmBillingPaymentUseCase;evidence:ReadDiagnosticEvidenceUseCase;
 files:AttachmentRepository;isReady:()=>Promise<boolean>;
 dashboard?:DiagnosticsDashboardUseCase;
 cancelDiagnosticTask?:(raw:unknown)=>Promise<unknown>;
}
export function createApp(c:HttpDependencies){
 const app=express();app.disable('x-powered-by');app.set('query parser','simple');
 app.use('/diagnostics/patient',createPatientHistoryModule());
 app.use((_q,r,n)=>{r.set('Cache-Control','no-store');r.set('X-Request-Id',randomUUID());n();});
 app.get('/health',(_q,r)=>r.json({service:'diagnostics',status:'ok'}));
 app.get('/health/ready',async(_q,r)=>{try{await c.isReady();r.json({service:'diagnostics',status:'ready',database:'shms_diagnostics'});}catch{r.status(503).json({service:'diagnostics',status:'not_ready'});}});
  registerVisitCompletionEvidence(app,'VISIT_COMPLETION_S4_KEY','S4_EVIDENCE_V2',readDiagnosticsCompletionEvidence);
  registerVisitCancellationRoute(app,'VISIT_COMPLETION_S4_KEY',(action,b)=>handleVisitCancellation(cancellationDb(),fn=>cancellationTransaction(fn,true),'global',action,b));
 const json=express.json({limit:'256kb',inflate:false,strict:true});
 const route=(method:'get'|'put'|'post',path:string,permission:Permission,handler:Handler)=>{
  const middleware:RequestHandler[] = method==='get'?[]:[json];
  app[method](path,...middleware,async(req:Request,res:Response)=>{
   const token=bearer(req),actor=await c.auth.authorize(token,permission);
   res.json({data:await handler(req,actor,token)});
  });
 };
 const dashboard=c.dashboard;if(dashboard)route('get','/diagnostics/dashboard','dia.order.read',(q,a)=>dashboard.execute(a,q.query));
 route('get','/diagnostics/catalog/configs','dia.catalog.read',(_q,a)=>c.configs.list(a));
 route('put','/diagnostics/catalog/configs/:serviceId','dia.catalog.manage',(q,a,t)=>c.configs.configure(a,t,q.params.serviceId,q.body));
 route('get','/diagnostics/catalog/shifts','dia.catalog.read',(_q,a)=>c.configs.shifts(a));
 route('post','/diagnostics/catalog/shifts','dia.catalog.manage',(q,a,t)=>c.configs.addShift(a,t,q.body));
 route('get','/diagnostics/orders','dia.order.read',(q,a)=>c.orders.list(a,q.query as Record<string,unknown>));
 route('get','/diagnostics/orders/:orderId','dia.order.read',(q,a)=>c.orders.detail(a,q.params.orderId));
 route('get','/diagnostics/tasks','dia.order.read',(q,a)=>c.tasks.list(a,q.query as Record<string,unknown>));
 route('get','/diagnostics/tasks/:taskId','dia.order.read',(q,a)=>c.tasks.detail(a,q.params.taskId));
 for(const kind of ['tasks','orders','shifts'] as const) route('post','/diagnostics/display-references/'+kind,kind==='shifts'?'dia.catalog.read':'dia.order.read',(q,a,t)=>diagnosticDisplayReferences(a,t,kind,q.body));
 route('get','/diagnostics/tasks/:taskId/work-readiness','dia.order.read',(q,a)=>c.tasks.workReadiness(a,q.params.taskId,q.query));
 route('get','/diagnostics/visits/:visitId/completion-readiness','dia.order.read',(q,a)=>c.tasks.visitReadiness(a,q.params.visitId,q.query));
 route('post','/diagnostics/tasks/:taskId/accept','dia.task.accept',(q,a)=>c.tasks.accept(a,q.params.taskId,q.body));
 route('post','/diagnostics/tasks/:taskId/start','dia.task.perform',(q,a)=>c.tasks.start(a,q.params.taskId,q.body));
 route('put','/diagnostics/tasks/:taskId/result/draft','dia.result.write',(q,a)=>c.results.draft(a,q.params.taskId,q.body));
 route('post','/diagnostics/tasks/:taskId/result/finalize','dia.result.write',(q,a)=>c.results.finalize(a,q.params.taskId,q.body));
 route('post','/diagnostics/tasks/:taskId/result/release','dia.result.release',(q,a)=>c.results.release(a,q.params.taskId,q.body));
 route('post','/diagnostics/tasks/:taskId/result/amend','dia.result.amend',(q,a)=>c.results.amend(a,q.params.taskId,q.body));
 route('get','/diagnostics/visits/:visitId/progress','dia.result.doctor-read',(q,a)=>c.results.doctorProgress(a,q.params.visitId,q.query));
 route('get','/diagnostics/visits/:visitId/results','dia.result.doctor-read',(q,a)=>c.results.doctorRead(a,q.params.visitId));
 route('post','/diagnostics/results/:resultId/acknowledge','dia.result.acknowledge',(q,a)=>c.results.acknowledge(a,q.params.resultId,q.body));
 route('get','/diagnostics/ai/resources','dia.catalog.read',(q,a)=>c.evidence.execute(a,q.query.serviceDate));
 app.post('/diagnostics/tasks/:taskId/attachments',express.raw({type:['application/pdf','image/png','image/jpeg'],limit:'8mb'}),async(req,res)=>{
  const actor=await c.auth.authorize(bearer(req),'dia.result.write');
  if(!Buffer.isBuffer(req.body))throw new DiagnosticError('INVALID_FILE','Yêu cầu tệp PDF/PNG/JPEG dạng raw',415);
  const result=await c.files.upload(actor,identifier(req.params.taskId),req.body,req.get('content-type')??'',req.get('x-file-name')??'attachment');
  res.status(201).json({data:result});
 });
 // Separate staff workflow endpoint; the existing doctor endpoint remains released-only.
 app.get('/diagnostics/tasks/:taskId/attachments/:id',async(req,res)=>{
  const purpose=req.query.purpose;
  const permission:Permission=purpose==='write'?'dia.result.write':purpose==='release'?'dia.result.release':purpose==='amend'?'dia.result.amend':(()=>{throw new DiagnosticError('INVALID_INPUT','Mục đích xem tệp không hợp lệ',400);})();
  const actor=await c.auth.authorize(bearer(req),permission);
  if(!c.files.downloadForTask)throw new DiagnosticError('NOT_AVAILABLE','Xem tệp tác vụ chưa sẵn sàng',503);
  const {file,stream}=await c.files.downloadForTask(actor,identifier(req.params.taskId),identifier(req.params.id),req.query.versionId===undefined?undefined:identifier(req.query.versionId));
  res.set('Content-Type',file.mime);res.set('X-Content-Type-Options','nosniff');
  res.set('Content-Disposition',`attachment; filename*=UTF-8''${encodeURIComponent(file.filename)}`);
  stream.on('error',()=>{if(res.headersSent)res.destroy();else res.status(500).end();});
  stream.pipe(res);
 });
 app.get('/diagnostics/attachments/:id',async(req,res)=>{
  const actor=await c.auth.authorize(bearer(req),'dia.result.doctor-read');
  const {file,stream}=await c.files.download(actor,identifier(req.params.id));
  res.set('Content-Type',file.mime);res.set('X-Content-Type-Options','nosniff');
  res.set('Content-Disposition',`attachment; filename*=UTF-8''${encodeURIComponent(file.filename)}`);
  stream.on('error',()=>{if(res.headersSent)res.destroy();else res.status(500).end();});
  stream.pipe(res);
 });
 // The gateway has no route for /internal/**. This command must also be authenticated at S6.
 app.post('/internal/billing/payments/confirm',express.json({limit:'4kb',strict:true,inflate:false}),async(req,res)=>{
  if(!keyMatches(process.env.BILLING_S4_SHARED_KEY,req.get('x-shms-billing-key')))
   throw new DiagnosticError('INTERNAL_CALLER_UNAUTHORIZED','Service key không hợp lệ',401);
  res.json({data:await c.billing.execute(req.body)});
 });
 app.post('/internal/s3/diagnostic-cancellations',express.json({limit:'8kb',strict:true,inflate:false}),async(req,res)=>{
  if(!keyMatches(process.env.DIAGNOSTIC_CANCEL_S3_S4_KEY,req.get('x-shms-cancellation-key')))throw new DiagnosticError('INTERNAL_CALLER_UNAUTHORIZED','Service key không hợp lệ',401);
  if(!c.cancelDiagnosticTask)throw new DiagnosticError('CANCELLATION_DISABLED','Hủy CLS chưa được cấu hình',503);
  res.json({data:await c.cancelDiagnosticTask(req.body)});
 });
 app.use((_req,res)=>res.status(404).json({error:{code:'NOT_FOUND',message:'Endpoint không tồn tại'}}));
 app.use((e:unknown,_req:Request,res:Response,_next:NextFunction)=>{
  if(e instanceof DiagnosticError){res.status(e.status).json({error:{code:e.code,message:e.message}});return;}
  const parser=e as {type?:string};
  if(parser?.type==='entity.parse.failed'){res.status(400).json({error:{code:'INVALID_JSON',message:'JSON không hợp lệ'}});return;}
  if(parser?.type==='entity.too.large'){res.status(413).json({error:{code:'PAYLOAD_TOO_LARGE',message:'Dữ liệu quá giới hạn'}});return;}
  console.error('S4_HTTP_UNEXPECTED',{name:e instanceof Error?e.name:'Unknown'});
  res.status(500).json({error:{code:'INTERNAL_ERROR',message:'Không thể xử lý yêu cầu'}});
 });
 return app;
}
// SHMS Clinical Workspace B patch: 1ef178b997e526948b453e57febb5fc961d5dd8b
