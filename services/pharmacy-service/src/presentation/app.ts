import express,{type Request,type ErrorRequestHandler} from 'express';
import {registerVisitCompletionEvidence} from './visit-completion-evidence.http.js';
import {registerVisitCancellationRoute} from '../infrastructure/visit-cancellation.js';
import {timingSafeEqual} from 'node:crypto';
import type {Actor,Authorization,Permission} from '../application/contracts.js';
import {check,object,PharmacyError} from '../domain/policy.js';
import type {DispensingBridge} from '../infrastructure/dispensing-bridge.js';
import type {PrescriptionProofReader} from '../infrastructure/s3-proof.js';
import type {MongoPharmacy,ReadTable} from '../infrastructure/mongo.js';
export function createApp(auth:Authorization,svc:MongoPharmacy,clinicalKey:string,proofReader?:PrescriptionProofReader,bridge?:DispensingBridge){const app=express();app.disable('x-powered-by');app.use((_q,r,next)=>{r.set('Cache-Control','no-store');next();});app.get('/health/live',(_q,r)=>r.json({status:'ok',service:'pharmacy-service'}));registerVisitCompletionEvidence(app,'VISIT_COMPLETION_S5_KEY','S5_EVIDENCE_V2',b=>svc.visitCompletionEvidence(b));registerVisitCancellationRoute(app,'VISIT_COMPLETION_S5_KEY',(action,b)=>svc.visitCancellation(action,b));app.use(express.json({limit:'256kb',strict:true,inflate:false}));
 function route(method:'get'|'post',path:string,permission:Permission,fn:(a:Actor,q:Request)=>Promise<unknown>){app[method]('/pharmacy'+path,async(q,r)=>{const token=/^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i.exec(q.get('authorization')??'')?.[1];check(token&&token.length<=8192,'AUTHENTICATION_REQUIRED',401);if(method==='post')check(q.is('application/json'),'UNSUPPORTED_MEDIA_TYPE',415);const a=await auth.authorize(token,permission);r.json({data:await fn(a,q)});});}
 for(const t of ['drugs','suppliers','warehouses'] as const){route('get','/'+t,'pha.catalog.read',(a,q)=>svc.list(a,t,q.query));route('get','/'+t+'/:id','pha.catalog.read',(a,q)=>svc.detail(a,t,q.params.id));route('post','/'+t,'pha.catalog.manage',(a,q)=>svc.createCatalog(a,t,q.body));route('post','/'+t+'/:id/update','pha.catalog.manage',(a,q)=>svc.updateCatalog(a,t,q.params.id,q.body));route('post','/'+t+'/:id/status','pha.catalog.manage',(a,q)=>svc.setCatalogStatus(a,t,q.params.id,q.body));}
 for(const [path,t] of [['receipts','goods_receipts'],['lots','stock_lots'],['movements','stock_movements'],['inventory/issues','stock_issues']] as const){route('get','/'+path,'pha.inventory.read',(a,q)=>svc.list(a,t,q.query));route('get','/'+path+'/:id','pha.inventory.read',(a,q)=>svc.detail(a,t,q.params.id));}
 route('get','/cost/receipts/:id','pha.cost.read',(a,q)=>svc.detail(a,'goods_receipts',q.params.id,true));route('get','/cost/lots/:id','pha.cost.read',(a,q)=>svc.detail(a,'stock_lots',q.params.id,true));
 route('post','/receipts','pha.receipt.manage',(a,q)=>svc.createReceipt(a,q.body));route('post','/receipts/:id/update','pha.receipt.manage',(a,q)=>svc.updateReceipt(a,q.params.id,q.body));route('post','/lots/:id/status','pha.inventory.manage',(a,q)=>svc.lotStatus(a,q.params.id,q.body));route('post','/receipts/:id/cancel','pha.receipt.manage',(a,q)=>svc.cancelReceipt(a,q.params.id,q.body));route('post','/receipts/:id/post','pha.receipt.post',(a,q)=>svc.postReceipt(a,q.params.id,q.body)); route('post','/inventory/issues','pha.inventory.manage',(a,q)=>svc.issueStock(a,q.body));
 route('get','/lots/:id/reconciliation','pha.inventory.read',(a,q)=>svc.reconcileLot(a,q.params.id));
 route('post','/inventory/fefo-preview','pha.inventory.read',(a,q)=>svc.preview(a,q.body));
 route('get','/prescription-queue','pha.reservation.read',(a,q)=>svc.prescriptionQueue(a,q.query,proofReader));
 route('get','/dashboard/reservations','pha.reservation.read',(a,q)=>svc.dashboardReservations(a,q.query));
 route('get','/dashboard/prescription-queue','pha.reservation.read',(a,q)=>svc.dashboardQueue(a,q.query,proofReader));
 route('get','/dashboard/stock','pha.inventory.read',(a,q)=>svc.dashboardStock(a,q.query));
 route('get','/inventory/low-stock','pha.inventory.read',(a,q)=>svc.lowStock(a,q.query));
 route('post','/reservations/:id/dispense-part','pha.dispense.manage',(a,q)=>svc.dispensePart(a,q.params.id,q.body,bridge));
 route('post','/display-references/reservations','pha.reservation.read',async(a,q)=>{const {patientIds,staffIds,...refs}=await svc.displayReferences(a,'prescription_reservations',q.body);check(auth.displayReferences,'DISPLAY_REFERENCES_UNAVAILABLE',503);const identity=await auth.displayReferences(q.get('authorization')??'',a.facilityId,patientIds,staffIds);return {...refs,...(identity&&typeof identity==='object'?identity:{})};});
 for(const [path,table] of [['lots','stock_lots'],['receipts','goods_receipts'],['issues','stock_issues'],['movements','stock_movements']] as const)route('post','/display-references/'+path,'pha.inventory.read',async(a,q)=>{const {patientIds:_p,staffIds:_s,...refs}=await svc.displayReferences(a,table,q.body);return refs;});
 route('get','/reservations','pha.reservation.read',(a,q)=>svc.list(a,'prescription_reservations',q.query));
 route('get','/visits/:id/reservation-readiness','pha.reservation.read',(a,q)=>svc.visitReservationReadiness(a,q.params.id,q.query));
 route('get','/reservations/:id','pha.reservation.read',(a,q)=>svc.detail(a,'prescription_reservations',q.params.id));
 route('post','/reservations','pha.reservation.manage',(a,q)=>{check(bridge,'DISPENSING_NOT_CONFIGURED',503);return svc.reservePrescription(a,q.body,proofReader,bridge);});
 route('post','/reservations/:id/release','pha.reservation.manage',(a,q)=>svc.releasePrescription(a,q.params.id,q.body,bridge));
 route('get','/reservations/:id/payment-status','pha.reservation.read',(a,q)=>svc.drugPaymentStatus(a,q.params.id,q.query,bridge));
 route('post','/reservations/:id/billing','pha.billing.manage',(a,q)=>svc.startDrugBilling(a,q.params.id,q.body,bridge));
 route('post','/reservations/:id/reallocate','pha.reservation.manage',(a,q)=>svc.reallocatePrescription(a,q.params.id,q.body));
 route('post','/reservations/:id/cancel-billing','pha.billing.manage',(a,q)=>svc.cancelDrugBilling(a,q.params.id,q.body,bridge));
 route('post','/reservations/:id/dispense','pha.dispense.manage',(a,q)=>svc.dispensePrescription(a,q.params.id,q.body,bridge));
 app.post('/internal/s3/prescribing-catalog',async(q,r)=>{const key=q.get('x-shms-service-key')??'';check(/^[a-f0-9]{64}$/i.test(key)&&/^[a-f0-9]{64}$/i.test(clinicalKey)&&timingSafeEqual(Buffer.from(key,'hex'),Buffer.from(clinicalKey,'hex')),'INTERNAL_CALLER_UNAUTHORIZED',401);check(q.is('application/json'),'UNSUPPORTED_MEDIA_TYPE',415);const b=object(q.body,['facilityId','query']);r.json({data:await svc.prescribingCatalog(b.facilityId,b.query)});});
 app.use((_q,r)=>r.status(404).json({error:{code:'ROUTE_NOT_FOUND'}}));const errors:ErrorRequestHandler=(e,_q,r,_next)=>{if(e instanceof PharmacyError){r.status(e.status).json({error:{code:e.code,message:e.message}});return;}if(e?.type==='entity.parse.failed'||e?.type==='entity.too.large'){r.status(e.type==='entity.too.large'?413:400).json({error:{code:'INVALID_BODY'}});return;}console.error('S5_REQUEST_FAILED',{name:e instanceof Error?e.name:'Unknown'});r.status(503).json({error:{code:'PHARMACY_UNAVAILABLE'}});};app.use(errors);return app;
}
