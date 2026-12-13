import {MongoClient, ObjectId, Decimal128, Int32, type ClientSession, type Db, type Document} from 'mongodb';
import {createHash} from 'node:crypto';
import {handleVisitCancellation,cancellationWriteOpen,hasCancellationFence,type CancellationIdentity,type CancellationAction} from './visit-cancellation.js';
import {reserveBusinessCode} from './business-code.js';
import {enqueueDispensed,createPharmacyOutboxIndexes} from './pharmacy-outbox.js';
import type {Actor} from '../application/contracts.js';
import type {Binding as VisitCompletionBinding} from '../domain/visit-completion-evidence.protocol.js';
import {cancellationProof} from '../domain/cancellation-proof.js';
import {saleLine,quoteTotal,invoiceProof,type SaleLine,type BillingQuote} from '../domain/sale-quote.js';
import type {DispensingBridge,RxLock} from './dispensing-bridge.js';
import {parseProof} from '../domain/prescription-proof.js';
import {canStartBilling,canExpireHold,holdExpiry,unbilledHoldMinutes} from '../domain/reservation-lifecycle.policy.js';
import type {PrescriptionProofReader} from './s3-proof.js';
import {selections,subtractSelection,literalPattern} from '../domain/fulfillment-selection.js';
import {changeStock,reconcileStock} from '../domain/stock-balance.js';
import {allocateFefo,catalogInput,check,code,date,expected,id,integer,object,PharmacyError,quantity,qstr,receiptInput,status,text,usable,vietnamDate} from '../domain/policy.js';
export type Catalog='drugs'|'suppliers'|'warehouses';
export type ReadTable=Catalog|'goods_receipts'|'stock_lots'|'stock_movements'|'stock_issues'|'prescription_reservations';
const codes={drugs:'drugCode',suppliers:'supplierCode',warehouses:'warehouseCode'} as const;
const oid=(s:unknown)=>new ObjectId(id(s));
const decimal=(s:string|number)=>Decimal128.fromString(String(s));
const toDate=(s:string)=>new Date(s+'T00:00:00.000Z');
const hash=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
function clean(v:unknown,includeCost:boolean):unknown {
 if(v instanceof ObjectId)return v.toHexString(); if(v instanceof Decimal128)return v.toString(); if(v instanceof Int32)return v.valueOf(); if(v instanceof Date)return v.toISOString();
 if(Array.isArray(v))return v.map(x=>clean(x,includeCost));
 if(v!==null&&typeof v==='object')return Object.fromEntries(Object.entries(v).filter(([k])=>!['requestHash','writeFence'].includes(k)&&(includeCost||!['unitCost','lineCost','totalCost'].includes(k))).map(([k,x])=>[k==='_id'?'id':k,clean(x,includeCost)]));return v;
}
function asView(x:unknown,cost=false){return clean(x,cost);}
export async function connect(uri:string){const client=new MongoClient(uri,{serverSelectionTimeoutMS:5000});try{await client.connect();const db=client.db();check(db.databaseName==='shms_pharmacy','WRONG_DATABASE',503);const hello=await db.admin().command({hello:1});check(typeof hello.setName==='string'&&hello.isWritablePrimary===true,'REPLICA_PRIMARY_REQUIRED',503);return{client,db};}catch(e){await client.close();throw e;}}
export async function createIndexes(db:Db){check(db.databaseName==='shms_pharmacy','WRONG_DATABASE',503);
 for(const k of ['drugs','suppliers','warehouses'] as const){await db.collection(k).createIndex({facilityId:1,[codes[k]]:1},{unique:true});await db.collection(k).createIndex({facilityId:1,status:1,_id:1});}
 await db.collection('drugs').createIndex({facilityId:1,registrationNo:1});await db.collection('drugs').createIndex({facilityId:1,displayName:1,status:1});await db.collection('drugs').createIndex({facilityId:1,'activeIngredients.name':1,status:1});
 await db.collection('goods_receipts').createIndex({facilityId:1,receiptNo:1},{unique:true});await db.collection('goods_receipts').createIndex({facilityId:1,warehouseId:1,status:1,_id:1});
 await db.collection('stock_lots').createIndex({facilityId:1,warehouseId:1,drugId:1,lotNo:1},{unique:true});await db.collection('stock_lots').createIndex({facilityId:1,warehouseId:1,drugId:1,status:1,expiryDate:1,_id:1});
 await db.collection('stock_movements').createIndex({facilityId:1,sourceType:1,sourceId:1,sourceLineId:1,lotId:1},{unique:true});await db.collection('stock_movements').createIndex({facilityId:1,movementNo:1},{unique:true});await db.collection('stock_movements').createIndex({facilityId:1,lotId:1,occurredAt:1,_id:1});
 await db.collection('stock_issues').createIndex({facilityId:1,issueNo:1},{unique:true});
 await db.collection('stock_issues').createIndex({facilityId:1,lotId:1,createdAt:1});
 await db.collection('prescription_reservations').createIndex({facilityId:1,operationId:1},{unique:true});
 await db.collection('prescription_reservations').createIndex({facilityId:1,prescriptionId:1},{unique:true,partialFilterExpression:{status:'RESERVED'}});
 await db.collection('prescription_reservations').createIndex({facilityId:1,prescriptionId:1},{name:'one_live_or_dispensed_prescription',unique:true,partialFilterExpression:{status:{$in:['RESERVED','DISPENSED']}}});
 await db.collection('prescription_reservations').createIndex({facilityId:1,status:1,_id:1});
 await db.collection('prescription_reservations').createIndex({facilityId:1,visitId:1,_id:1});
 await db.collection('prescription_reservations').createIndex({facilityId:1,status:1,'allocations.lotId':1});
 await db.collection('prescription_reservations').createIndex({status:1,billingState:1,billingLastAttemptAt:1,_id:1});
 await db.collection('prescription_reservations').createIndex({status:1,s3Sync:1,s3LastAttemptAt:1,_id:1});
 await db.collection('prescription_reservations').createIndex({status:1,fenceState:1,fenceLastAttemptAt:1,_id:1});
 await db.collection('prescription_reservations').createIndex({status:1,holdExpiresAt:1,_id:1});
 await db.collection('reservation_reallocations').createIndex({facilityId:1,reservationId:1,createdAt:1});
 await db.collection('partial_dispense_receipts').createIndex({facilityId:1,operationId:1},{unique:true});
 await db.collection('partial_dispense_receipts').createIndex({facilityId:1,reservationId:1,_id:1});
 await createPharmacyOutboxIndexes(db);
 await db.collection('audit_events').createIndex({facilityId:1,targetId:1,occurredAt:1});
}
export class MongoPharmacy {
 constructor(private readonly client:MongoClient,private readonly db:Db,private readonly clock=()=>new Date()){check(db.databaseName==='shms_pharmacy','WRONG_DATABASE',503);}
 private c(t:string){return this.db.collection(t);}
 private scope(a:Actor){return{facilityId:oid(a.facilityId)};}
 private base(a:Actor,now:Date){return{_id:new ObjectId(),...this.scope(a),createdAt:now,updatedAt:now,version:new Int32(0)};}
 private async tx<T>(fn:(s:ClientSession)=>Promise<T>):Promise<T>{const s=this.client.startSession();try{return await s.withTransaction(()=>fn(s),{readPreference:'primary',readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:5000});}catch(e){if(typeof e==='object'&&e!==null&&'code'in e&&e.code===11000)throw new PharmacyError('DUPLICATE_KEY',409);throw e;}finally{await s.endSession();}}
 private catalogDocument(t:Catalog,raw:unknown,allowAuto=false):Document{const b=catalogInput(t,raw,allowAuto) as Document;if(t==='drugs'){b.shelfLifeMonths=new Int32(b.shelfLifeMonths);b.lowStockThreshold=decimal(b.lowStockThreshold);b.unitConversions=b.unitConversions.map((x:Document)=>({...x,factor:decimal(x.factor),salePrice:decimal(x.salePrice)}));}return b;}
 private async get(a:Actor,t:string,raw:unknown,s?:ClientSession){const r=await this.c(t).findOne({...this.scope(a),_id:oid(raw)},s?{session:s}:{});check(r,'NOT_FOUND',404);return r;}
 private async audit(a:Actor,action:string,targetId:ObjectId,now:Date,s:ClientSession){await this.c('audit_events').insertOne({_id:new ObjectId(),...this.scope(a),actorAccountId:oid(a.accountId),actorStaffId:oid(a.staffId),action,targetId,occurredAt:now},{session:s});}
 // All receipt mutations write the same master records as catalog updates, preventing stale active checks.
 private async active(a:Actor,t:Catalog,raw:unknown,s:ClientSession){const d=await this.c(t).findOneAndUpdate({...this.scope(a),_id:oid(raw),status:'ACTIVE'},{$inc:{writeFence:1}},{session:s,returnDocument:'after'});check(d,'CATALOG_NOT_ACTIVE_OR_NOT_FOUND',409);return d;}
 async list(a:Actor,t:ReadTable,raw:unknown,cost=false){const b=object(raw,['page','limit','status','drugId','warehouseId','lotId','q','supplierId','from','to','expiryWithinDays']);const num=(x:unknown,def:number,max:number)=>x===undefined?def:(check(typeof x==='string'&&/^[1-9]\d*$/.test(x),'INVALID_PAGINATION'),integer(Number(x),1,max));const page=num(b.page,1,1000),limit=num(b.limit,25,100);const filter:Document=this.scope(a);if(b.status!==undefined){check(typeof b.status==='string'&&/^[A-Z_]{1,20}$/.test(b.status)&&t!=='stock_movements'&&t!=='stock_issues','INVALID_STATUS');filter.status=b.status;}for(const k of ['drugId','warehouseId','lotId'] as const)if(b[k]!==undefined){check((t==='stock_lots'&&k!=='lotId')||(t==='stock_movements'||t==='stock_issues')||((t==='goods_receipts'||t==='prescription_reservations')&&k==='warehouseId')||(t==='goods_receipts'&&k==='drugId'),'INVALID_FILTER');filter[t==='goods_receipts'&&k==='drugId'?'items.drugId':k]=oid(b[k]);}if(b.q!==undefined&&b.q!==''){const term=text(b.q,100),pattern=new RegExp(literalPattern(term),'i');const fields:Partial<Record<ReadTable,string[]>>={drugs:['drugCode','displayName','originalName','registrationNo','activeIngredients.name'],suppliers:['supplierCode','name','taxCode'],warehouses:['warehouseCode','name'],goods_receipts:['receiptNo','supplierInvoiceRef','items.lotNo'],stock_lots:['lotNo'],prescription_reservations:['prescriptionNo']};const f=fields[t];check(f,'INVALID_FILTER');filter.$or=f.map(k=>({[k]:pattern}));if(t==='prescription_reservations'&&/^[a-f0-9]{24}$/i.test(term)){const x=new ObjectId(term);filter.$or.push({_id:x},{visitId:x},{prescriptionId:x},{patientId:x});}}if(b.supplierId!==undefined){check(t==='goods_receipts','INVALID_FILTER');filter.supplierId=oid(b.supplierId);}if(b.from!==undefined||b.to!==undefined){check(t==='goods_receipts','INVALID_FILTER');const from=b.from===undefined?undefined:toDate(date(b.from)),to=b.to===undefined?undefined:toDate(date(b.to));check(!from||!to||from<=to,'INVALID_DATE_RANGE');const range:Document={};if(from)range.$gte=new Date(+from-7*3600000);if(to)range.$lt=new Date(+to+17*3600000);filter.createdAt=range;}if(b.expiryWithinDays!==undefined){check(t==='stock_lots'&&typeof b.expiryWithinDays==='string'&&/^[1-9]\d*$/.test(b.expiryWithinDays),'INVALID_FILTER');const days=integer(Number(b.expiryWithinDays),1,365),today=toDate(vietnamDate(this.clock()));filter.expiryDate={$gt:today,$lte:new Date(+today+days*86400000)};filter.onHand={$gt:decimal(0)};}const rows=await this.c(t).find(filter,{maxTimeMS:5000}).sort({_id:1}).skip((page-1)*limit).limit(limit+1).toArray();return{items:asView(rows.slice(0,limit),cost),page,limit,hasMore:rows.length>limit};}
 async visitCancellation(action:CancellationAction,b:CancellationIdentity){return handleVisitCancellation(this.db,fn=>this.tx(fn),'global',action,b);}
 async visitCompletionEvidence(b:VisitCompletionBinding){
  return this.tx(async session=>{
   const rows=await this.c('prescription_reservations').find({facilityId:oid(b.facilityId),visitId:oid(b.visitId)},{session,maxTimeMS:3000}).limit(101).toArray();
   check(rows.length<=100&&rows.every(r=>String(r.patientId)===b.patientId),'VISIT_EVIDENCE_SCOPE',409);
   const reservations=rows.map(r=>{
    let quote:{drugId:string;amount:number}[]=[];
    if(r.saleQuote){const q=r.saleQuote as BillingQuote;check(q.facilityId===b.facilityId&&q.visitId===b.visitId&&q.patientId===b.patientId&&q.reservationId===String(r._id),'VISIT_EVIDENCE_SCOPE',409);const total=quoteTotal(q.items);check(q.items.every(i=>saleLine(i.drugId,i.description,i.unit,i.quantity,i.unitPrice).amount===i.amount),'VISIT_EVIDENCE_QUOTE',409);check(r.saleTotal===undefined||r.saleTotal===total,'VISIT_EVIDENCE_QUOTE',409);quote=q.items.map(i=>({drugId:i.drugId,amount:i.amount}));}
    check(r.partiallyDispensed===undefined||Array.isArray(r.partiallyDispensed),'VISIT_EVIDENCE_PARTIAL',409);
    return {id:String(r._id),prescriptionId:String(r.prescriptionId),prescriptionVersion:Number(r.prescriptionVersion),contentHash:r.contentHash,status:r.status,billingState:r.billingState??null,s3Sync:r.s3Sync??null,invoiceId:r.invoiceId?String(r.invoiceId):null,partial:Array.isArray(r.partiallyDispensed)&&r.partiallyDispensed.length>0,quote};
   });
   return {blockers:[],reservations};
  });
 }
 async visitReservationReadiness(a:Actor,rawId:unknown,raw:unknown){
  object(raw,[]);const visitId=id(rawId);
  const rows=await this.c('prescription_reservations').find({...this.scope(a),visitId:oid(visitId)},{projection:{status:1,billingState:1,s3Sync:1,patientId:1},maxTimeMS:3000}).limit(101).toArray();
  check(rows.length<=100,'VISIT_RESERVATION_LIMIT',409);
  const patients=new Set(rows.map(r=>String(r.patientId??'')));check(patients.size<=1&&[...patients].every(p=>/^[a-f0-9]{24}$/.test(p)),'VISIT_RESERVATION_SCOPE',409);
  return{visitId,reservationCount:rows.length,pending:rows.filter(r=>!['RELEASED','DISPENSED'].includes(r.status)||['PENDING','CANCEL_PENDING'].includes(r.billingState)||r.status==='DISPENSED'&&r.s3Sync!=='DONE').length,dispensed:rows.filter(r=>r.status==='DISPENSED').length,released:rows.filter(r=>r.status==='RELEASED').length,scope:'S5_LOCAL_ONLY',sourceEnumeration:'NOT_ATTESTED',checkedAt:this.clock().toISOString()};
 }
 async displayReferences(a:Actor,table:ReadTable,raw:unknown){
  const b=object(raw,['ids']);check(Array.isArray(b.ids)&&b.ids.length>0&&b.ids.length<=100,'INVALID_INPUT');const ids=b.ids.map(id);check(new Set(ids).size===ids.length,'INVALID_INPUT');
  const rows=await this.c(table).find({...this.scope(a),_id:{$in:ids.map(oid)}},{maxTimeMS:3000}).toArray();
  const collect=(values:unknown[])=>[...new Set(values.flatMap(v=>v instanceof ObjectId?[v.toHexString()]:typeof v==='string'&&/^[a-f0-9]{24}$/.test(v)?[v]:[]))];
  const nested=(key:string)=>rows.flatMap(r=>Array.isArray(r[key])?r[key] as Document[]:[]);
  const items=[...nested('items'),...nested('allocations'),...nested('partiallyDispensed')];
  const refs=async(t:string,values:unknown[],name:string,code:string)=>{const keys=collect(values);check(keys.length<=1000,'DISPLAY_REFERENCES_LIMIT',409);const data=await this.c(t).find({...this.scope(a),_id:{$in:keys.map(oid)}},{projection:{_id:1,[name]:1,[code]:1},maxTimeMS:3000}).toArray();return data.filter(r=>typeof r[name]==='string'&&r[name].trim()).map(r=>({id:r._id.toHexString(),name:r[name],code:typeof r[code]==='string'?r[code]:''}));};
  const [drugs,warehouses,suppliers,lots]=await Promise.all([refs('drugs',[...rows,...items].map(x=>x.drugId),'displayName','drugCode'),refs('warehouses',rows.map(x=>x.warehouseId),'name','warehouseCode'),refs('suppliers',rows.map(x=>x.supplierId),'name','supplierCode'),refs('stock_lots',[...rows,...items].map(x=>x.lotId),'lotNo','lotNo')]);
  return {drugs,warehouses,suppliers,lots,patientIds:table==='prescription_reservations'?collect(rows.map(x=>x.patientId)):[],staffIds:table==='prescription_reservations'?collect(rows.flatMap(x=>[x.reservedBy,x.dispensedBy])):[]};
 }
 async prescriptionQueue(a:Actor,raw:unknown,reader?:PrescriptionProofReader){
  const b=object(raw,['q','after','limit']);const q=b.q===undefined||b.q===''?'':text(b.q,100),after=b.after===undefined?undefined:id(b.after);const limit=b.limit===undefined?25:(check(typeof b.limit==='string'&&/^[1-9]\d*$/.test(b.limit),'INVALID_PAGINATION'),integer(Number(b.limit),1,50));
  check(reader?.list,'S3_QUEUE_NOT_CONFIGURED',503);const page=object(await reader.list(a.facilityId,q,after,limit),['items','nextAfter']);check(Array.isArray(page.items)&&page.items.length<=limit,'S3_QUEUE_INVALID',503);
  const rows=page.items.map(raw=>{const x=object(raw,['id','visitId','facilityId','prescriptionNo','patientId','doctorId','patientName','patientCode','signedAt','items']);check(x.facilityId===a.facilityId&&typeof x.signedAt==='string'&&Number.isFinite(Date.parse(x.signedAt))&&Array.isArray(x.items)&&x.items.length>0&&x.items.length<=100,'S3_QUEUE_INVALID',503);const items=x.items.map(v=>{const i=object(v,['drugId','name','quantity','unit','dose','frequency','instruction']);return{drugId:id(i.drugId),name:text(i.name,300),quantity:qstr(quantity(i.quantity)),unit:text(i.unit,100),dose:text(i.dose,100),frequency:text(i.frequency,200),instruction:text(i.instruction,1000)};});return{id:id(x.id),visitId:id(x.visitId),prescriptionNo:text(x.prescriptionNo,100),patientId:id(x.patientId),doctorId:id(x.doctorId),patientName:text(x.patientName,300),patientCode:text(x.patientCode,100),signedAt:x.signedAt,items};});
  const nextAfter=page.nextAfter===null?null:id(page.nextAfter);check(nextAfter===null||(!after||nextAfter>after),'S3_QUEUE_INVALID',503);check(new Set(rows.map(x=>x.id)).size===rows.length&&rows.every(x=>!after||x.id>after),'S3_QUEUE_INVALID',503);
  const used=await this.c('prescription_reservations').find({...this.scope(a),prescriptionId:{$in:rows.map(x=>oid(x.id))},status:{$in:['RESERVED','DISPENSED']}},{projection:{prescriptionId:1}}).toArray();const excluded=new Set(used.map(x=>x.prescriptionId.toHexString()));return{items:rows.filter(x=>!excluded.has(x.id)),nextAfter};
 }
 async dashboardReservations(a:Actor,raw:unknown){
  object(raw,[]);const at=this.clock(),date=vietnamDate(at),from=new Date(date+'T00:00:00+07:00'),to=new Date(+from+86400000),facilityId=oid(a.facilityId);
  const rows=await this.c('prescription_reservations').aggregate([{$match:{facilityId}},{$group:{_id:null,reserved:{$sum:{$cond:[{$eq:['$status','RESERVED']},1,0]}},unbilled:{$sum:{$cond:[{$and:[{$eq:['$status','RESERVED']},{$eq:[{$ifNull:['$billingState',null]},null]}]},1,0]}},invoiceLinked:{$sum:{$cond:[{$and:[{$eq:['$status','RESERVED']},{$eq:['$billingState','INVOICED']}]},1,0]}},dispensedToday:{$sum:{$cond:[{$and:[{$eq:['$status','DISPENSED']},{$gte:['$dispensedAt',from]},{$lt:['$dispensedAt',to]}]},1,0]}}}}],{maxTimeMS:5000}).toArray();const x=rows[0];return{facilityId:a.facilityId,date,observedAt:at.toISOString(),reserved:Number(x?.reserved??0),unbilled:Number(x?.unbilled??0),invoiceLinked:Number(x?.invoiceLinked??0),dispensedToday:Number(x?.dispensedToday??0)};
 }
 async dashboardQueue(a:Actor,raw:unknown,reader?:PrescriptionProofReader){object(raw,[]);const ids=new Set<string>();let after:string|null=null;let complete=false;for(let p=0;p<10;p++){const r=await this.prescriptionQueue(a,{limit:'50',...(after?{after}:{})},reader);for(const x of r.items)ids.add(x.id);if(r.nextAfter===null){complete=true;break;}after=r.nextAfter;}return{facilityId:a.facilityId,observedAt:this.clock().toISOString(),count:ids.size,complete};}
 async dashboardStock(a:Actor,raw:unknown){object(raw,[]);const at=this.clock(),facilityId=oid(a.facilityId),today=toDate(vietnamDate(at));const rows=await this.c('drugs').aggregate([...this.lowStockPipeline(facilityId,today),{$count:'count'}],{maxTimeMS:5000}).toArray();return{facilityId:a.facilityId,observedAt:at.toISOString(),lowStock:Number(rows[0]?.count??0)};}
 private lowStockPipeline(facilityId:ObjectId,today:Date,warehouseId?:ObjectId):Document[]{return [{$match:{facilityId,status:'ACTIVE',lowStockThreshold:{$gt:decimal(0)}}},{$lookup:{from:'stock_lots',let:{drug:'$_id'},pipeline:[{$match:{facilityId,status:'ACTIVE',expiryDate:{$gt:today},...(warehouseId?{warehouseId}:{}),$expr:{$eq:['$drugId','$$drug']}}},{$group:{_id:null,available:{$sum:{$subtract:['$onHand','$reserved']}}}}],as:'stock'}},{$set:{available:{$ifNull:[{$arrayElemAt:['$stock.available',0]},decimal(0)]}}},{$match:{$expr:{$lt:['$available','$lowStockThreshold']}}}];}
 async lowStock(a:Actor,raw:unknown){
  const b=object(raw,['warehouseId','page','limit']);const warehouseId=b.warehouseId===undefined?undefined:oid(b.warehouseId);if(warehouseId)check(await this.c('warehouses').findOne({...this.scope(a),_id:warehouseId}),'NOT_FOUND',404);
  const num=(x:unknown,d:number,m:number)=>x===undefined?d:(check(typeof x==='string'&&/^[1-9]\d*$/.test(x),'INVALID_PAGINATION'),integer(Number(x),1,m));const page=num(b.page,1,1000),limit=num(b.limit,25,100),facilityId=oid(a.facilityId),today=toDate(vietnamDate(this.clock()));
  const rows=await this.c('drugs').aggregate([...this.lowStockPipeline(facilityId,today,warehouseId),{$sort:{_id:1}},{$skip:(page-1)*limit},{$limit:limit+1},{$project:{drugCode:1,displayName:1,baseUnit:1,available:1,lowStockThreshold:1}}],{maxTimeMS:5000}).toArray();return{items:asView(rows.slice(0,limit)),page,limit,hasMore:rows.length>limit};
 }
 async detail(a:Actor,t:ReadTable,id:unknown,cost=false){const row=await this.get(a,t,id);if(t!=='prescription_reservations'||!row.partiallyDispensed?.length)return asView(row,cost);const history=await this.c('partial_dispense_receipts').find({...this.scope(a),reservationId:row._id},{maxTimeMS:3000}).sort({_id:1}).limit(101).toArray();return asView({...row,partialHistory:history.slice(0,100),partialHistoryHasMore:history.length>100},cost);}
 async createCatalog(a:Actor,t:Catalog,raw:unknown){const body=this.catalogDocument(t,raw,true);if(body[codes[t]])check(!new RegExp(`^${{drugs:'DRG',suppliers:'SUP',warehouses:'WH'}[t]}-[0-9]{6}$`).test(String(body[codes[t]])),'RESERVED_CODE_NAMESPACE');if(!body[codes[t]])body[codes[t]]=await reserveBusinessCode(this.db,oid(a.facilityId),t,codes[t],{drugs:'DRG',suppliers:'SUP',warehouses:'WH'}[t]);return this.tx(async s=>{const now=this.clock(),d={...this.base(a,now),...body,status:'ACTIVE'};await this.c(t).insertOne(d,{session:s});await this.audit(a,t+'.create',d._id,now,s);return asView(d);});}
 async updateCatalog(a:Actor,t:Catalog,rawId:unknown,raw:unknown){const b=object(raw,['expectedVersion','data']);const ver=expected(b.expectedVersion),body=this.catalogDocument(t,b.data);return this.tx(async s=>{const d=await this.get(a,t,rawId,s);check(Number(d.version)===ver,'VERSION_CONFLICT',409);check(body[codes[t]]===d[codes[t]],'IMMUTABLE_CODE',409);if(t==='drugs')check(body.baseUnit===d.baseUnit,'IMMUTABLE_BASE_UNIT',409);const now=this.clock();const updated=await this.c(t).findOneAndUpdate({...this.scope(a),_id:d._id,version:ver},{$set:{...body,updatedAt:now},$inc:{version:1}},{session:s,returnDocument:'after'});check(updated,'VERSION_CONFLICT',409);await this.audit(a,t+'.update',d._id,now,s);return asView(updated);});}
 async setCatalogStatus(a:Actor,t:Catalog,rawId:unknown,raw:unknown){const b=object(raw,['expectedVersion','status']);const ver=expected(b.expectedVersion),next=status(b.status);return this.tx(async s=>{const d=await this.get(a,t,rawId,s);check(Number(d.version)===ver,'VERSION_CONFLICT',409);if(d.status===next)return asView(d);if(next==='INACTIVE'&&(t==='drugs'||t==='warehouses')){const k=t==='drugs'?'drugId':'warehouseId';check(!await this.c('stock_lots').findOne({...this.scope(a),[k]:d._id,onHand:{$gt:decimal(0)}},{session:s}),'STOCK_REMAINS',409);}const now=this.clock(),r=await this.c(t).findOneAndUpdate({...this.scope(a),_id:d._id,version:ver},{$set:{status:next,updatedAt:now},$inc:{version:1}},{session:s,returnDocument:'after'});check(r,'VERSION_CONFLICT',409);await this.audit(a,t+'.status',d._id,now,s);return asView(r);});}
 private async validateReceipt(a:Actor,b:ReturnType<typeof receiptInput>,now:Date,s:ClientSession){await this.active(a,'suppliers',b.supplierId,s);await this.active(a,'warehouses',b.warehouseId,s);for(const i of b.items){const drug=await this.active(a,'drugs',i.drugId,s);check(drug.baseUnit===i.unit,'UNIT_MISMATCH',409);check(usable(i.expiryDate,now),'LOT_EXPIRED',409);check(!i.manufactureDate||i.manufactureDate<=vietnamDate(now),'MANUFACTURE_IN_FUTURE');}}
 private storedItems(items:ReturnType<typeof receiptInput>['items']){return items.map(i=>({...i,drugId:oid(i.drugId),manufactureDate:i.manufactureDate?toDate(i.manufactureDate):null,expiryDate:toDate(i.expiryDate),quantity:decimal(i.quantity),unitCost:decimal(i.unitCost),lineCost:decimal(i.lineCost)}));}
 async createReceipt(a:Actor,raw:unknown){const b=receiptInput(raw),requestHash=hash(b);const execute=()=>this.tx(async s=>{const prior=await this.c('goods_receipts').findOne({...this.scope(a),receiptNo:b.receiptNo},{session:s});if(prior){check(prior.requestHash===requestHash&&prior.receivedBy.equals(oid(a.staffId)),'RECEIPT_NUMBER_CONFLICT',409);return asView(prior);}const now=this.clock();await this.validateReceipt(a,b,now,s);const d={...this.base(a,now),...b,supplierId:oid(b.supplierId),warehouseId:oid(b.warehouseId),items:this.storedItems(b.items),totalCost:decimal(b.totalCost),status:'DRAFT',receivedAt:now,receivedBy:oid(a.staffId),postedAt:null,postedBy:null,requestHash};await this.c('goods_receipts').insertOne(d,{session:s});await this.audit(a,'receipt.create',d._id,now,s);return asView(d);});try{return await execute();}catch(e){if(e instanceof PharmacyError&&e.code==='DUPLICATE_KEY')return execute();throw e;}}
 async updateReceipt(a:Actor,rawId:unknown,raw:unknown){const b=object(raw,['expectedVersion','data']),ver=expected(b.expectedVersion),input=receiptInput(b.data);return this.tx(async s=>{const d=await this.get(a,'goods_receipts',rawId,s);check(Number(d.version)===ver,'VERSION_CONFLICT',409);check(d.status==='DRAFT','RECEIPT_NOT_DRAFT',409);check(d.receiptNo===input.receiptNo,'IMMUTABLE_RECEIPT_NO',409);const now=this.clock();await this.validateReceipt(a,input,now,s);const r=await this.c('goods_receipts').findOneAndUpdate({...this.scope(a),_id:d._id,version:ver,status:'DRAFT'},{$set:{supplierId:oid(input.supplierId),warehouseId:oid(input.warehouseId),supplierInvoiceRef:input.supplierInvoiceRef,items:this.storedItems(input.items),totalCost:decimal(input.totalCost),updatedAt:now},$inc:{version:1}},{session:s,returnDocument:'after'});check(r,'VERSION_CONFLICT',409);await this.audit(a,'receipt.update',d._id,now,s);return asView(r);});}
 async cancelReceipt(a:Actor,rawId:unknown,raw:unknown){const b=object(raw,['expectedVersion','reason']),ver=expected(b.expectedVersion),reason=text(b.reason,500);return this.tx(async s=>{const d=await this.get(a,'goods_receipts',rawId,s);if(d.status==='CANCELLED'&&Number(d.version)===ver+1&&d.cancelReason===reason&&d.cancelledBy.equals(oid(a.staffId)))return asView(d);check(Number(d.version)===ver,'VERSION_CONFLICT',409);check(d.status==='DRAFT','RECEIPT_NOT_DRAFT',409);const now=this.clock(),r=await this.c('goods_receipts').findOneAndUpdate({...this.scope(a),_id:d._id,version:ver,status:'DRAFT'},{$set:{status:'CANCELLED',cancelReason:reason,cancelledAt:now,cancelledBy:oid(a.staffId),updatedAt:now},$inc:{version:1}},{session:s,returnDocument:'after'});check(r,'VERSION_CONFLICT',409);await this.audit(a,'receipt.cancel',d._id,now,s);return asView(r);});}
 async postReceipt(a:Actor,rawId:unknown,raw:unknown){const b=object(raw,['expectedVersion']),ver=expected(b.expectedVersion);return this.tx(async s=>{const d=await this.get(a,'goods_receipts',rawId,s);if(d.status==='POSTED'&&Number(d.version)===ver+1&&d.postedBy.equals(oid(a.staffId)))return asView(d);check(Number(d.version)===ver,'VERSION_CONFLICT',409);check(d.status==='DRAFT','RECEIPT_NOT_DRAFT',409);const now=this.clock();await this.active(a,'warehouses',d.warehouseId.toHexString(),s);await this.active(a,'suppliers',d.supplierId.toHexString(),s);
 // Write receipt first in transaction to serialize concurrent POST; rollback includes all stock writes.
 const posted=await this.c('goods_receipts').findOneAndUpdate({...this.scope(a),_id:d._id,version:ver,status:'DRAFT'},{$set:{status:'POSTED',postedAt:now,postedBy:oid(a.staffId),updatedAt:now},$inc:{version:1}},{session:s,returnDocument:'after'});check(posted,'VERSION_CONFLICT',409);
 for(const i of d.items as Document[]){const drug=await this.active(a,'drugs',i.drugId.toHexString(),s);check(drug.baseUnit===i.unit,'UNIT_MISMATCH',409);check(usable(i.expiryDate.toISOString().slice(0,10),now),'LOT_EXPIRED',409);const key={...this.scope(a),warehouseId:d.warehouseId,drugId:i.drugId,lotNo:i.lotNo};const lot=await this.c('stock_lots').findOne(key,{session:s});const add=quantity(i.quantity.toString());let lotId:ObjectId;let balance:string;
 if(lot){check(lot.status==='ACTIVE'&&lot.expiryDate.getTime()===i.expiryDate.getTime()&&(lot.manufactureDate?.getTime()??null)===(i.manufactureDate?.getTime()??null)&&lot.unitCost.toString()===i.unitCost.toString(),'LOT_METADATA_CONFLICT',409);const on=quantity(lot.onHand.toString(),true),reserved=quantity(lot.reserved.toString(),true);check(reserved<=on,'STOCK_INCONSISTENT',409);balance=qstr(on+add);lotId=lot._id;const r=await this.c('stock_lots').updateOne({...key,_id:lotId,version:lot.version},{$set:{onHand:decimal(balance),updatedAt:now},$inc:{version:1}},{session:s});check(r.modifiedCount===1,'VERSION_CONFLICT',409);}
 else{const row={...this.base(a,now),...key,goodsReceiptId:d._id,manufactureDate:i.manufactureDate,expiryDate:i.expiryDate,onHand:decimal(qstr(add)),reserved:decimal('0.000'),unitCost:i.unitCost,status:'ACTIVE'};lotId=row._id;balance=qstr(add);await this.c('stock_lots').insertOne(row,{session:s});}
 const movementId=new ObjectId();await this.c('stock_movements').insertOne({_id:movementId,...this.scope(a),createdAt:now,movementNo:'MOV-'+movementId.toHexString().toUpperCase(),warehouseId:d.warehouseId,drugId:i.drugId,lotId,movementType:'RECEIPT',quantityDelta:i.quantity,balanceAfter:decimal(balance),sourceType:'GOODS_RECEIPT',sourceId:d._id,sourceLineId:i.lineId,actorId:oid(a.staffId),occurredAt:now,reversalOfId:null,note:null},{session:s});}
 await this.audit(a,'receipt.post',d._id,now,s);return asView(posted);});}
 async lotStatus(a:Actor,rawId:unknown,raw:unknown){const b=object(raw,['expectedVersion','status','reason']),ver=expected(b.expectedVersion),next=b.status,reason=text(b.reason,500);check(next==='ACTIVE'||next==='QUARANTINED'||next==='RECALLED'||next==='EXPIRED','INVALID_LOT_STATUS');return this.tx(async s=>{const d=await this.get(a,'stock_lots',rawId,s);check(Number(d.version)===ver,'VERSION_CONFLICT',409);check(d.status==='ACTIVE'||d.status==='QUARANTINED','LOT_STATUS_TERMINAL',409);if(next==='ACTIVE')check(quantity(d.reserved.toString(),true)===0n,'LOT_RESERVED',409);const now=this.clock(),valid=usable(d.expiryDate.toISOString().slice(0,10),now);if(next==='ACTIVE')check(valid,'LOT_EXPIRED',409);if(next==='EXPIRED')check(!valid,'LOT_NOT_EXPIRED',409);if(next===d.status)return asView(d);const r=await this.c('stock_lots').findOneAndUpdate({...this.scope(a),_id:d._id,version:ver},{$set:{status:next,statusReason:reason,updatedAt:now},$inc:{version:1}},{session:s,returnDocument:'after'});check(r,'VERSION_CONFLICT',409);await this.audit(a,'lot.status.'+next,d._id,now,s);return asView(r);});}
 /** Manual non-dispensing issue. Does not accept patient/prescription identifiers. */
 async issueStock(a:Actor,raw:unknown){
  const b=object(raw,['issueNo','lotId','quantity','expectedVersion','reasonCode','reason']);
  const issueNo=code(b.issueNo),lotId=oid(b.lotId),amount=quantity(b.quantity),ver=expected(b.expectedVersion),reason=text(b.reason,500),reasonCode=b.reasonCode;
  check(reasonCode==='EXPIRED'||reasonCode==='DAMAGED'||reasonCode==='RECALLED'||reasonCode==='STOCKTAKE_LOSS','INVALID_ISSUE_REASON');
  const requestHash=hash({issueNo,lotId:lotId.toHexString(),quantity:qstr(amount),expectedVersion:ver,reasonCode,reason});
  const execute=()=>this.tx(async s=>{
   const key={...this.scope(a),issueNo};
   const prior=await this.c('stock_issues').findOne(key,{session:s});
   if(prior){check(prior.requestHash===requestHash&&prior.actorId.equals(oid(a.staffId)),'ISSUE_NUMBER_CONFLICT',409);return asView(prior);}
   const lot=await this.get(a,'stock_lots',lotId.toHexString(),s),now=this.clock();
   check(Number(lot.version)===ver,'VERSION_CONFLICT',409);
   if(reasonCode==='EXPIRED')check(!usable(lot.expiryDate.toISOString().slice(0,10),now),'LOT_NOT_EXPIRED',409);
   if(reasonCode==='RECALLED')check(lot.status==='RECALLED','LOT_NOT_RECALLED',409);
   const next=changeStock({onHand:quantity(lot.onHand.toString(),true),reserved:quantity(lot.reserved.toString(),true)},'ISSUE',amount);
   if(!next.ok)throw new PharmacyError(next.code,409);
   const row={...this.base(a,now),issueNo,lotId,drugId:lot.drugId,warehouseId:lot.warehouseId,quantity:decimal(qstr(amount)),balanceAfter:decimal(qstr(next.balance.onHand)),reasonCode,reason,actorId:oid(a.staffId),requestHash};
   await this.c('stock_issues').insertOne(row,{session:s});
   const updated=await this.c('stock_lots').updateOne({...this.scope(a),_id:lotId,version:ver},{$set:{onHand:row.balanceAfter,updatedAt:now},$inc:{version:1}},{session:s});
   check(updated.modifiedCount===1,'VERSION_CONFLICT',409);
   const movementId=new ObjectId();
   await this.c('stock_movements').insertOne({_id:movementId,...this.scope(a),createdAt:now,movementNo:'MOV-'+movementId.toHexString().toUpperCase(),warehouseId:lot.warehouseId,drugId:lot.drugId,lotId,movementType:'ISSUE',quantityDelta:decimal('-'+qstr(amount)),balanceAfter:row.balanceAfter,sourceType:'STOCK_ISSUE',sourceId:row._id,sourceLineId:'1',actorId:oid(a.staffId),occurredAt:now,reversalOfId:null,note:reason},{session:s});
   await this.audit(a,'stock.issue',row._id,now,s);
   return asView(row);
  });
  try{return await execute();}catch(e){if(e instanceof PharmacyError&&e.code==='DUPLICATE_KEY')return execute();throw e;}
 }
 /** Read-only point-in-time reconciliation; never silently rewrites balances. */
 async reconcileLot(a:Actor,rawId:unknown){return this.tx(async s=>{
  const lot=await this.get(a,'stock_lots',rawId,s);
  const rows=await this.c('stock_movements').aggregate([{$match:{...this.scope(a),lotId:lot._id}},{$group:{_id:null,total:{$sum:'$quantityDelta'},movementCount:{$sum:1},invalid:{$sum:{$cond:[{$eq:[{$type:'$quantityDelta'},'decimal']},0,1]}}}}],{session:s,maxTimeMS:5000}).toArray();
  const summary=rows[0];check(!summary||summary.invalid===0,'INVALID_LEDGER',409);
  const signed=(v:string)=>{check(/^-?[0-9]+(?:\.[0-9]{1,3})?$/.test(v),'INVALID_LEDGER',409);const neg=v.startsWith('-'),[whole,frac='']=(neg?v.slice(1):v).split('.');const n=BigInt(whole!)*1000n+BigInt(frac.padEnd(3,'0'));return neg?-n:n;};
  const total=summary?signed(summary.total.toString()):0n;
  const onHand=quantity(lot.onHand.toString(),true),reserved=quantity(lot.reserved.toString(),true),result=reconcileStock({onHand,reserved},total);
  const format=(n:bigint)=>{const abs=n<0n?-n:n;return `${n<0n?'-':''}${abs/1000n}.${String(abs%1000n).padStart(3,'0')}`;};
  const held=await this.c('prescription_reservations').aggregate([{$match:{...this.scope(a),status:'RESERVED','allocations.lotId':lot._id}},{$unwind:'$allocations'},{$match:{'allocations.lotId':lot._id}},{$group:{_id:null,total:{$sum:'$allocations.quantity'},invalid:{$sum:{$cond:[{$eq:[{$type:'$allocations.quantity'},'decimal']},0,1]}}}}],{session:s,maxTimeMS:5000}).toArray();
  check(!held[0]||held[0].invalid===0,'INVALID_RESERVATION_LEDGER',409);const reservationTotal=held[0]?signed(held[0].total.toString()):0n;
  return{lotId:lot._id.toHexString(),onHand:qstr(onHand),reserved:qstr(reserved),reservationTotal:format(reservationTotal),reservationDifference:format(reserved-reservationTotal),reservationConsistent:reservationTotal===reserved,ledgerTotal:format(total),difference:format(result.difference),consistent:result.consistent,movementCount:summary?.movementCount??0,version:Number(lot.version)};
 });}
 async reservePrescription(a:Actor,raw:unknown,reader?:PrescriptionProofReader,bridge?:DispensingBridge){
  const b=object(raw,['operationId','prescriptionId','warehouseId']),operationId=id(b.operationId),prescriptionId=id(b.prescriptionId),warehouseId=id(b.warehouseId);
  const requestHash=hash({operationId,prescriptionId,warehouseId,staffId:a.staffId});
  const key={...this.scope(a),operationId:oid(operationId)};
  const replay=(p:Document)=>{check(p.requestHash===requestHash,'RESERVATION_REPLAY_CONFLICT',409);return p;};
   const finish=(row:Document)=>this.ensureReservationFence(a,row,bridge);
   const prior=await this.c('prescription_reservations').findOne(key);if(prior)return finish(replay(prior));
  check(reader,'S3_PROOF_NOT_CONFIGURED',503);
  const proof=parseProof(await reader.read(a.facilityId,prescriptionId),a.facilityId,prescriptionId);
  const execute=()=>this.tx(async s=>{
   check(await cancellationWriteOpen(this.db,s),'VISIT_CANCELLATION_WRITE_PAUSED',503);
   check(!await hasCancellationFence(this.db,s,a.facilityId,proof.visitId),'VISIT_CANCELLED',409);
   const prev=await this.c('prescription_reservations').findOne(key,{session:s});if(prev)return replay(prev);
   check(!await this.c('prescription_reservations').findOne({...this.scope(a),prescriptionId:oid(prescriptionId),status:{$in:['RESERVED','DISPENSED']}},{session:s}),'PRESCRIPTION_ALREADY_RESERVED',409);
   const now=this.clock();await this.active(a,'warehouses',warehouseId,s);
   const allocations:{lotId:ObjectId;drugId:ObjectId;quantity:Decimal128;expiryDate:Date}[]=[];
   for(const item of proof.totals){
    const d=await this.active(a,'drugs',item.drugId,s);check(d.baseUnit===item.unit,'UNIT_MISMATCH',409);
    const lots=await this.c('stock_lots').find({...this.scope(a),warehouseId:oid(warehouseId),drugId:oid(item.drugId),status:'ACTIVE',expiryDate:{$gt:toDate(vietnamDate(now))}},{session:s}).sort({expiryDate:1,_id:1}).limit(1001).toArray();
    check(lots.length<=1000,'TOO_MANY_LOTS',409);
    const result=allocateFefo(lots.map(l=>({id:l._id.toHexString(),expiryDate:l.expiryDate.toISOString().slice(0,10),status:l.status,onHand:l.onHand.toString(),reserved:l.reserved.toString()})),item.quantity,now);
    check(result.complete,'INSUFFICIENT_AVAILABLE_STOCK',409);
    for(const x of result.allocations){
     check(allocations.length<1000,'TOO_MANY_ALLOCATIONS',409);
     const lot=lots.find(l=>l._id.toHexString()===x.lotId)!;
     const next=changeStock({onHand:quantity(lot.onHand.toString(),true),reserved:quantity(lot.reserved.toString(),true)},'RESERVE',quantity(x.quantity));check(next.ok,next.ok?'':next.code,409);
     const w=await this.c('stock_lots').updateOne({...this.scope(a),_id:lot._id,version:lot.version},{$set:{reserved:decimal(qstr(next.balance.reserved)),updatedAt:now},$inc:{version:1}},{session:s});check(w.modifiedCount===1,'VERSION_CONFLICT',409);
     allocations.push({lotId:lot._id,drugId:oid(item.drugId),quantity:decimal(x.quantity),expiryDate:lot.expiryDate});
    }
   }
   const row={...this.base(a,now),...key,prescriptionId:oid(prescriptionId),patientId:oid(proof.patientId),visitId:oid(proof.visitId),prescriptionNo:proof.prescriptionNo,prescriptionVersion:proof.version,contentHash:proof.contentHash,warehouseId:oid(warehouseId),items:proof.items,allocations,requestHash,status:'RESERVED',reservedBy:oid(a.staffId),reservedAt:now,releasedAt:null,releaseReason:null,...(bridge?{fenceState:'PENDING',reservationActorAccountId:oid(a.accountId),holdExpiresAt:holdExpiry(now,unbilledHoldMinutes(process.env.PHARMACY_UNBILLED_HOLD_MINUTES))}:{})};
    await this.c('prescription_reservations').insertOne(row,{session:s});await this.audit(a,'prescription.reserve',row._id,now,s);return row;
  });
  let row:Document;try{row=await execute();}catch(e){if(e instanceof PharmacyError&&e.code==='DUPLICATE_KEY'){const p=await this.c('prescription_reservations').findOne(key);if(!p)throw new PharmacyError('PRESCRIPTION_ALREADY_RESERVED',409);row=replay(p);}else throw e;}return finish(row);
 }
  private async ensureReservationFence(a:Actor,row:Document,bridge?:DispensingBridge){
   if(row.status!=='RESERVED'||row.fenceState===undefined||row.fenceState==='LOCKED')return asView(row);
   check(row.fenceState==='PENDING'&&!row.billingState,'RESERVATION_FENCE_PENDING_RELEASE',409);
   check(bridge,'DISPENSING_NOT_CONFIGURED',503);
   // A local durable row exists before the remote write; retry the exact same reservation ID.
   await bridge.lock(this.rxLock(a,row));
   return this.tx(async s=>{
    const current=await this.get(a,'prescription_reservations',row._id.toHexString(),s);
    if(current.status==='RESERVED'&&current.fenceState==='LOCKED')return asView(current);
    check(current.status==='RESERVED'&&current.fenceState==='PENDING'&&!current.billingState,'RESERVATION_FENCE_PENDING_RELEASE',409);
    const now=this.clock(),next=await this.c('prescription_reservations').findOneAndUpdate({...this.scope(a),_id:current._id,version:current.version,status:'RESERVED',fenceState:'PENDING'},{$set:{fenceState:'LOCKED',updatedAt:now},$inc:{version:1}},{session:s,returnDocument:'after'});
    check(next,'VERSION_CONFLICT',409);await this.audit(a,'prescription.reserve-fenced',current._id,now,s);return asView(next);
   });
  }
  async releasePrescription(a:Actor,rawId:unknown,raw:unknown,bridge?:DispensingBridge){
   const b=object(raw,['expectedVersion','reason']),ver=expected(b.expectedVersion),reason=text(b.reason,500);
   const initial=await this.get(a,'prescription_reservations',rawId);
   if(initial.fenceState!==undefined){
    check(bridge,'DISPENSING_NOT_CONFIGURED',503);
    const row=await this.tx(async s=>{
     const r=await this.get(a,'prescription_reservations',rawId,s);
     if(r.status==='RELEASED'&&r.fenceState==='UNLOCKED'){
      check(r.releaseReason===reason&&r.releasedBy.equals(oid(a.staffId))&&(ver===r.releaseStartVersion||ver===Number(r.version)),'RELEASE_REPLAY_CONFLICT',409);return r;
     }
     check(r.status==='RESERVED'&&!r.billingState,'BILLING_LOCKED_RELEASE_UNSUPPORTED',409);
     if(r.fenceState==='RELEASING'){
      check(r.releaseReason===reason&&r.releaseRequestedBy.equals(oid(a.staffId))&&(ver===r.releaseStartVersion||ver===Number(r.version)),'RELEASE_REPLAY_CONFLICT',409);return r;
     }
     check(['PENDING','LOCKED'].includes(r.fenceState)&&Number(r.version)===ver,'VERSION_CONFLICT',409);
     const now=this.clock(),next=await this.c('prescription_reservations').findOneAndUpdate({...this.scope(a),_id:r._id,version:r.version,status:'RESERVED',fenceState:r.fenceState},{$set:{fenceState:'RELEASING',releaseStartVersion:ver,releaseReason:reason,releaseRequestedBy:oid(a.staffId),releaseRequestedAccountId:oid(a.accountId),updatedAt:now},$inc:{version:1}},{session:s,returnDocument:'after'});
     check(next,'VERSION_CONFLICT',409);await this.audit(a,'prescription.release-requested',r._id,now,s);return next;
    });
    if(row.status==='RELEASED')return asView(row);
    // S3 tombstone prevents a late reserve/lock retry from re-acquiring this ID.
    await bridge.unlock(this.rxLock(a,row));
    return this.tx(async s=>{
     const r=await this.get(a,'prescription_reservations',rawId,s);
     if(r.status==='RELEASED'&&r.fenceState==='UNLOCKED')return asView(r);
     check(r.status==='RESERVED'&&r.fenceState==='RELEASING'&&!r.billingState,'VERSION_CONFLICT',409);
     const now=this.clock();await this.releaseAllocations(a,r,now,s);
     const next=await this.c('prescription_reservations').findOneAndUpdate({...this.scope(a),_id:r._id,version:r.version,status:'RESERVED',fenceState:'RELEASING'},{$set:{status:'RELEASED',fenceState:'UNLOCKED',releasedBy:r.releaseRequestedBy,releasedAt:now,updatedAt:now},$inc:{version:1}},{session:s,returnDocument:'after'});
     check(next,'VERSION_CONFLICT',409);await this.audit(a,'prescription.release',r._id,now,s);return asView(next);
    });
   }
  return this.tx(async s=>{const row=await this.get(a,'prescription_reservations',rawId,s);
   if(row.status==='RELEASED'&&Number(row.version)===ver+1&&row.releaseReason===reason&&row.releasedBy.equals(oid(a.staffId)))return asView(row);
   check(Number(row.version)===ver,'VERSION_CONFLICT',409);check(row.status==='RESERVED','RESERVATION_NOT_ACTIVE',409);check(!row.billingState,'BILLING_LOCKED_RELEASE_UNSUPPORTED',409);
   const now=this.clock();
   for(const x of row.allocations as Document[]){const lot=await this.get(a,'stock_lots',x.lotId.toHexString(),s);check(lot.drugId.equals(x.drugId)&&lot.warehouseId.equals(row.warehouseId),'STOCK_INCONSISTENT',409);
    const next=changeStock({onHand:quantity(lot.onHand.toString(),true),reserved:quantity(lot.reserved.toString(),true)},'RELEASE',quantity(x.quantity.toString()));check(next.ok,next.ok?'':next.code,409);
    const w=await this.c('stock_lots').updateOne({...this.scope(a),_id:lot._id,version:lot.version},{$set:{reserved:decimal(qstr(next.balance.reserved)),updatedAt:now},$inc:{version:1}},{session:s});check(w.modifiedCount===1,'VERSION_CONFLICT',409);
   }
   const updated=await this.c('prescription_reservations').findOneAndUpdate({...this.scope(a),_id:row._id,version:ver,status:'RESERVED'},{$set:{status:'RELEASED',releaseReason:reason,releasedBy:oid(a.staffId),releasedAt:now,updatedAt:now},$inc:{version:1}},{session:s,returnDocument:'after'});check(updated,'VERSION_CONFLICT',409);await this.audit(a,'prescription.release',row._id,now,s);return asView(updated);
  });
 }
 private rxLock(a:Actor,row:Document):RxLock{return {facilityId:a.facilityId,prescriptionId:row.prescriptionId.toHexString(),reservationId:row._id.toHexString(),contentHash:row.contentHash};}
 private async verifyLots(a:Actor,row:Document,now:Date,s:ClientSession){
  await this.active(a,'warehouses',row.warehouseId.toHexString(),s);
  for(const x of row.allocations as Document[]){const l=await this.get(a,'stock_lots',x.lotId.toHexString(),s);check(l.drugId.equals(x.drugId)&&l.warehouseId.equals(row.warehouseId)&&l.expiryDate.getTime()===x.expiryDate.getTime(),'STOCK_INCONSISTENT',409);check(l.status==='ACTIVE'&&usable(l.expiryDate.toISOString().slice(0,10),now),'LOT_NOT_DISPENSABLE',409);const n=changeStock({onHand:quantity(l.onHand.toString(),true),reserved:quantity(l.reserved.toString(),true)},'DISPENSE',quantity(x.quantity.toString()));check(n.ok,n.ok?'':n.code,409);}
 }
 async drugPaymentStatus(a:Actor,rawId:unknown,raw:unknown,bridge?:DispensingBridge){
  object(raw,[]);check(bridge,'DISPENSING_NOT_CONFIGURED',503);
  const row=await this.get(a,'prescription_reservations',rawId);
  check(row.status==='RESERVED'&&row.billingState==='INVOICED'&&row.invoiceId&&row.saleQuote,'BILLING_REQUIRED',409);
  const proof=invoiceProof(await bridge.invoice(row.saleQuote,true),row.saleQuote,false);
  check(row.invoiceId.equals(oid(proof.invoiceId)),'BILLING_PROOF_INVALID',503);
  const current=await this.get(a,'prescription_reservations',rawId);
  check(current.status==='RESERVED'&&current.billingState==='INVOICED'&&Number(current.version)===Number(row.version)&&current.invoiceId?.equals(row.invoiceId),'VERSION_CONFLICT',409);
  return {...proof,reservationId:row._id.toHexString(),version:Number(row.version),checkedAt:this.clock().toISOString()};
 }
 async startDrugBilling(a:Actor,rawId:unknown,raw:unknown,bridge?:DispensingBridge){
  const b=object(raw,['expectedVersion']),ver=expected(b.expectedVersion);check(bridge,'DISPENSING_NOT_CONFIGURED',503);
  const row=await this.tx(async s=>{const r=await this.get(a,'prescription_reservations',rawId,s);check(r.status==='RESERVED','RESERVATION_NOT_ACTIVE',409);
   if(r.billingState){check(['PENDING','INVOICED'].includes(r.billingState),'BILLING_CANCELLING',409);check(ver===Number(r.version)||ver===r.billingStartVersion,'VERSION_CONFLICT',409);return r;}
   check(Number(r.version)===ver,'VERSION_CONFLICT',409);const now=this.clock();check(canStartBilling(r.fenceState,r.holdExpiresAt,now),'RESERVATION_FENCE_OR_HOLD_EXPIRED',409);await this.verifyLots(a,r,now,s);
   const totals=new Map<string,{unit:string;amount:bigint}>();for(const i of r.items as Document[]){const prev=totals.get(i.drugId);check(!prev||prev.unit===i.unit,'UNIT_MISMATCH',409);totals.set(i.drugId,{unit:i.unit,amount:(prev?.amount??0n)+quantity(i.quantity)});}
   const items:SaleLine[]=[];for(const [drugId,x] of [...totals].sort(([a],[b])=>a.localeCompare(b))){const d=await this.active(a,'drugs',drugId,s);const p=(d.unitConversions as Document[]).find(u=>u.unit===x.unit&&u.factor.toString()==='1.000'&&u.saleEnabled===true);check(d.baseUnit===x.unit&&p,'DRUG_SALE_PRICE_NOT_FOUND',409);items.push(saleLine(drugId,d.displayName,x.unit,qstr(x.amount),Number(p.salePrice.toString())));}
   quoteTotal(items);const saleQuote:BillingQuote={facilityId:a.facilityId,reservationId:r._id.toHexString(),patientId:r.patientId.toHexString(),visitId:r.visitId.toHexString(),actorAccountId:a.accountId,items};
   const n=await this.c('prescription_reservations').findOneAndUpdate({...this.scope(a),_id:r._id,version:ver,status:'RESERVED'},{$set:{billingState:'PENDING',billingStartVersion:ver,billingActorStaffId:oid(a.staffId),saleQuote,updatedAt:now},$inc:{version:1}},{session:s,returnDocument:'after'});check(n,'VERSION_CONFLICT',409);await this.audit(a,'prescription.billing-start',r._id,now,s);return n;
  });
  if(row.billingState==='INVOICED')return asView(row);
  await bridge.lock(this.rxLock(a,row));const proof=invoiceProof(await bridge.invoice(row.saleQuote,false),row.saleQuote,false);
  return this.tx(async s=>{const r=await this.get(a,'prescription_reservations',rawId,s);check(r.status==='RESERVED'||r.status==='DISPENSED','RESERVATION_NOT_ACTIVE',409);if(r.invoiceId){check(r.invoiceId.equals(oid(proof.invoiceId)),'BILLING_PROOF_INVALID',503);return asView(r);}
   const now=this.clock(),n=await this.c('prescription_reservations').findOneAndUpdate({...this.scope(a),_id:r._id,version:r.version,status:'RESERVED',billingState:'PENDING'},{$set:{billingState:'INVOICED',invoiceId:oid(proof.invoiceId),saleTotal:proof.amount,updatedAt:now},$inc:{version:1}},{session:s,returnDocument:'after'});check(n,'VERSION_CONFLICT',409);await this.audit(a,'prescription.invoice-linked',r._id,now,s);return asView(n);
  });
 }
 async dispensePrescription(a:Actor,rawId:unknown,raw:unknown,bridge?:DispensingBridge){
  const b=object(raw,['expectedVersion']),ver=expected(b.expectedVersion);check(bridge,'DISPENSING_NOT_CONFIGURED',503);
  const prior=await this.get(a,'prescription_reservations',rawId);
  if(prior.status!=='DISPENSED'){
   check(prior.status==='RESERVED'&&prior.billingState==='INVOICED'&&prior.invoiceId,'BILLING_REQUIRED',409);check(Number(prior.version)===ver,'VERSION_CONFLICT',409);
   await bridge.lock(this.rxLock(a,prior));const proof=invoiceProof(await bridge.invoice(prior.saleQuote,true),prior.saleQuote,true);check(prior.invoiceId.equals(oid(proof.invoiceId)),'BILLING_PROOF_INVALID',503);
   await this.tx(async s=>{const r=await this.get(a,'prescription_reservations',rawId,s);if(r.status==='DISPENSED')return;check(r.status==='RESERVED'&&r.billingState==='INVOICED'&&Number(r.version)===ver&&r.invoiceId.equals(oid(proof.invoiceId)),'VERSION_CONFLICT',409);
    const now=this.clock();await this.verifyLots(a,r,now,s);
    for(const x of r.allocations as Document[]){const lot=await this.get(a,'stock_lots',x.lotId.toHexString(),s),amount=quantity(x.quantity.toString());const n=changeStock({onHand:quantity(lot.onHand.toString(),true),reserved:quantity(lot.reserved.toString(),true)},'DISPENSE',amount);check(n.ok,n.ok?'':n.code,409);
     const w=await this.c('stock_lots').updateOne({...this.scope(a),_id:lot._id,version:lot.version},{$set:{onHand:decimal(qstr(n.balance.onHand)),reserved:decimal(qstr(n.balance.reserved)),updatedAt:now},$inc:{version:1}},{session:s});check(w.modifiedCount===1,'VERSION_CONFLICT',409);
     const movementId=new ObjectId();await this.c('stock_movements').insertOne({_id:movementId,...this.scope(a),createdAt:now,movementNo:'MOV-'+movementId.toHexString().toUpperCase(),warehouseId:r.warehouseId,drugId:x.drugId,lotId:lot._id,movementType:'DISPENSE',quantityDelta:decimal('-'+qstr(amount)),balanceAfter:decimal(qstr(n.balance.onHand)),sourceType:'PRESCRIPTION_DISPENSE',sourceId:r._id,sourceLineId:x.drugId.toHexString(),actorId:oid(a.staffId),occurredAt:now,reversalOfId:null,note:null},{session:s});
    }
    const w=await this.c('prescription_reservations').updateOne({...this.scope(a),_id:r._id,version:ver,status:'RESERVED'},{$set:{status:'DISPENSED',billingState:'PAID',dispensedBy:oid(a.staffId),dispensedAt:now,s3Sync:'PENDING',updatedAt:now},$inc:{version:1}},{session:s});check(w.modifiedCount===1,'VERSION_CONFLICT',409);await this.audit(a,'prescription.dispense',r._id,now,s);
    await enqueueDispensed(this.db,s,{...this.rxLock(a,r),eventId:r._id.toHexString(),eventType:'PrescriptionDispensed.v1',occurredAt:now.toISOString()});
   });
  }else check(ver===Number(prior.version)||ver===Number(prior.version)-1,'VERSION_CONFLICT',409);
  // Committed inventory is never rolled back on a network error. Retry the same endpoint to synchronize S3.
  const done=await this.get(a,'prescription_reservations',rawId);if(done.s3Sync!=='DONE'){
   try{await bridge.complete(this.rxLock(a,done));await this.c('prescription_reservations').updateOne({...this.scope(a),_id:done._id,status:'DISPENSED',s3Sync:'PENDING'},{$set:{s3Sync:'DONE'}});}catch{/* durable pending marker; explicit retry */}
  }
  return asView(await this.get(a,'prescription_reservations',rawId));
 }
 async dispensePart(a:Actor,rawId:unknown,raw:unknown,bridge?:DispensingBridge){
  const b=object(raw,['expectedVersion','operationId','lots']),ver=expected(b.expectedVersion),op=id(b.operationId),requested=selections(b.lots);check(bridge,'DISPENSING_NOT_CONFIGURED',503);
  const requestHash=hash({reservationId:id(rawId),staffId:a.staffId,ver,requested});const key={...this.scope(a),operationId:oid(op)};
  const replay=async(p:Document)=>{check(p.requestHash===requestHash,'DISPENSE_REPLAY_CONFLICT',409);return asView(await this.get(a,'prescription_reservations',rawId));};
  const receipt=await this.c('partial_dispense_receipts').findOne(key);if(receipt)return replay(receipt);
  const prior=await this.get(a,'prescription_reservations',rawId);check(prior.status==='RESERVED'&&prior.billingState==='INVOICED'&&prior.invoiceId,'BILLING_REQUIRED',409);check(Number(prior.version)===ver,'VERSION_CONFLICT',409);
  await bridge.lock(this.rxLock(a,prior));const proof=invoiceProof(await bridge.invoice(prior.saleQuote,true),prior.saleQuote,true);check(prior.invoiceId.equals(oid(proof.invoiceId)),'BILLING_PROOF_INVALID',503);
  try{return await this.tx(async s=>{
   const r=await this.get(a,'prescription_reservations',rawId,s);const prev=await this.c('partial_dispense_receipts').findOne(key,{session:s});if(prev){check(prev.requestHash===requestHash,'DISPENSE_REPLAY_CONFLICT',409);return asView(r);}
   check(r.status==='RESERVED'&&r.billingState==='INVOICED'&&Number(r.version)===ver&&r.invoiceId.equals(oid(proof.invoiceId)),'VERSION_CONFLICT',409);
   check(Number(r.partialCount??0)<100,'PARTIAL_DELIVERY_LIMIT',409);
   const remaining=subtractSelection((r.allocations as Document[]).map(x=>({lotId:x.lotId.toHexString(),quantity:x.quantity.toString()})),requested);check(remaining.length>0,'USE_FINAL_DISPENSE',409);
   const now = this.clock(),
  selected = requested.map(x => {
    const old = (r.allocations as Document[])
      .find(l => l.lotId.equals(oid(x.lotId)))!;

    return {
      ...old,
      lotId: old.lotId,
      drugId: old.drugId,
      expiryDate: old.expiryDate,
      quantity: decimal(x.quantity)
    };
  });
   await this.verifyLots(a,{...r,allocations:selected},now,s);
   for(const x of selected){const lot=await this.get(a,'stock_lots',x.lotId.toHexString(),s),amount=quantity(x.quantity.toString());const n=changeStock({onHand:quantity(lot.onHand.toString(),true),reserved:quantity(lot.reserved.toString(),true)},'DISPENSE',amount);check(n.ok,n.ok?'':n.code,409);
    const w=await this.c('stock_lots').updateOne({...this.scope(a),_id:lot._id,version:lot.version},{$set:{onHand:decimal(qstr(n.balance.onHand)),reserved:decimal(qstr(n.balance.reserved)),updatedAt:now},$inc:{version:1}},{session:s});check(w.modifiedCount===1,'VERSION_CONFLICT',409);
    const movementId=new ObjectId();await this.c('stock_movements').insertOne({_id:movementId,...this.scope(a),createdAt:now,movementNo:'MOV-'+movementId.toHexString().toUpperCase(),warehouseId:r.warehouseId,drugId:x.drugId,lotId:lot._id,movementType:'DISPENSE',quantityDelta:decimal('-'+qstr(amount)),balanceAfter:decimal(qstr(n.balance.onHand)),sourceType:'PRESCRIPTION_DISPENSE',sourceId:r._id,sourceLineId:op+':'+x.drugId.toHexString(),actorId:oid(a.staffId),occurredAt:now,reversalOfId:null,note:'PARTIAL'},{session:s});}
   const allocations=remaining.map(x=>({...((r.allocations as Document[]).find(l=>l.lotId.equals(oid(x.lotId)))!),quantity:decimal(x.quantity)}));
   const totals=new Map<string,bigint>();for(const x of [...(r.partiallyDispensed??[]),...selected] as Document[]){const k=x.drugId.toHexString();totals.set(k,(totals.get(k)??0n)+quantity(x.quantity.toString()));}
   const partiallyDispensed=[...totals].map(([drugId,n])=>({drugId:oid(drugId),quantity:decimal(qstr(n))}));
   const next=await this.c('prescription_reservations').findOneAndUpdate({...this.scope(a),_id:r._id,version:ver,status:'RESERVED'},{$set:{allocations,partiallyDispensed,updatedAt:now},$inc:{version:1,partialCount:1}},{session:s,returnDocument:'after'});check(next,'VERSION_CONFLICT',409);
   await this.c('partial_dispense_receipts').insertOne({...this.base(a,now),...key,reservationId:r._id,requestHash,allocations:selected,staffId:oid(a.staffId)},{session:s});await this.audit(a,'prescription.dispense-part',r._id,now,s);return asView(next);
  });}catch(e){if(e instanceof PharmacyError&&e.code==='DUPLICATE_KEY'){const p=await this.c('partial_dispense_receipts').findOne(key);if(p)return replay(p);}throw e;}
 }
 async reallocatePrescription(a:Actor,rawId:unknown,raw:unknown){
  const b=object(raw,['expectedVersion','reason','lots']),ver=expected(b.expectedVersion),reason=text(b.reason,500),manual=b.lots===undefined?undefined:selections(b.lots),selectionHash=hash(manual??null);
  return this.tx(async s=>{
   const r=await this.get(a,'prescription_reservations',rawId,s);
   if(r.status==='RESERVED'&&Number(r.version)===ver+1&&r.lastReallocation?.fromVersion===ver&&r.lastReallocation.reason===reason&&r.lastReallocation.staffId.equals(oid(a.staffId))){check((r.lastReallocation.selectionHash??hash(null))===selectionHash,'REALLOCATION_REPLAY_CONFLICT',409);return asView(r);}
   check(r.status==='RESERVED'&&(!r.billingState||r.billingState==='INVOICED')&&(r.fenceState===undefined||r.fenceState==='LOCKED'),'RESERVATION_NOT_REALLOCATABLE',409);check(Number(r.version)===ver,'VERSION_CONFLICT',409);
   const now=this.clock();await this.active(a,'warehouses',r.warehouseId.toHexString(),s);
   // Recompute quantities from immutable prescription items; release old allocations inside the same transaction.
   const totals=new Map<string,{unit:string;amount:bigint}>();for(const i of r.items as Document[]){const p=totals.get(i.drugId);check(!p||p.unit===i.unit,'UNIT_MISMATCH',409);totals.set(i.drugId,{unit:i.unit,amount:(p?.amount??0n)+quantity(i.quantity)});}
   for(const x of (r.partiallyDispensed??[]) as Document[]){const k=x.drugId.toHexString(),t=totals.get(k);check(t&&t.amount>=quantity(x.quantity.toString()),'STOCK_INCONSISTENT',409);t.amount-=quantity(x.quantity.toString());if(t.amount===0n)totals.delete(k);}
   await this.releaseAllocations(a,r,now,s);
   const allocations:{lotId:ObjectId;drugId:ObjectId;quantity:Decimal128;expiryDate:Date}[]=[];
   const consumed=new Set<string>();
   for(const [drugId,item] of [...totals].sort(([a],[b])=>a.localeCompare(b))){
    const d=await this.active(a,'drugs',drugId,s);check(d.baseUnit===item.unit,'UNIT_MISMATCH',409);
    const lots=await this.c('stock_lots').find({...this.scope(a),warehouseId:r.warehouseId,drugId:oid(drugId),status:'ACTIVE',expiryDate:{$gt:toDate(vietnamDate(now))}},{session:s}).sort({expiryDate:1,_id:1}).limit(1001).toArray();check(lots.length<=1000,'TOO_MANY_LOTS',409);
    const chosen=manual?.filter(x=>lots.some(l=>l._id.equals(oid(x.lotId))));
    if(chosen){check(chosen.reduce((n,x)=>n+quantity(x.quantity),0n)===item.amount,'MANUAL_SELECTION_QUANTITY_MISMATCH',409);for(const x of chosen)consumed.add(x.lotId);}
    const result=chosen?{allocations:chosen,complete:true}:allocateFefo(lots.map(l=>({id:l._id.toHexString(),expiryDate:l.expiryDate.toISOString().slice(0,10),status:l.status,onHand:l.onHand.toString(),reserved:l.reserved.toString()})),qstr(item.amount),now);check(result.complete,'INSUFFICIENT_AVAILABLE_STOCK',409);
    for(const x of result.allocations){check(allocations.length<1000,'TOO_MANY_ALLOCATIONS',409);const lot=lots.find(l=>l._id.toHexString()===x.lotId)!;const n=changeStock({onHand:quantity(lot.onHand.toString(),true),reserved:quantity(lot.reserved.toString(),true)},'RESERVE',quantity(x.quantity));check(n.ok,n.ok?'':n.code,409);
     const w=await this.c('stock_lots').updateOne({...this.scope(a),_id:lot._id,version:lot.version},{$set:{reserved:decimal(qstr(n.balance.reserved)),updatedAt:now},$inc:{version:1}},{session:s});check(w.modifiedCount===1,'VERSION_CONFLICT',409);allocations.push({lotId:lot._id,drugId:oid(drugId),quantity:decimal(x.quantity),expiryDate:lot.expiryDate});}
   }
   check(!manual||consumed.size===manual.length,'MANUAL_SELECTION_INVALID_LOT',409);
   const next=await this.c('prescription_reservations').findOneAndUpdate({...this.scope(a),_id:r._id,version:ver,status:'RESERVED'},{$set:{allocations,lastReallocation:{fromVersion:ver,reason,selectionHash,staffId:oid(a.staffId),at:now},updatedAt:now},$inc:{version:1}},{session:s,returnDocument:'after'});check(next,'VERSION_CONFLICT',409);
   await this.c('reservation_reallocations').insertOne({...this.base(a,now),reservationId:r._id,previous:r.allocations,next:allocations,reason,actorStaffId:oid(a.staffId)},{session:s});await this.audit(a,'prescription.reallocate',r._id,now,s);return asView(next);
  });
 }
 private async releaseAllocations(a:Actor,r:Document,now:Date,s:ClientSession){
  for(const x of r.allocations as Document[]){const lot=await this.get(a,'stock_lots',x.lotId.toHexString(),s);check(lot.drugId.equals(x.drugId)&&lot.warehouseId.equals(r.warehouseId),'STOCK_INCONSISTENT',409);const n=changeStock({onHand:quantity(lot.onHand.toString(),true),reserved:quantity(lot.reserved.toString(),true)},'RELEASE',quantity(x.quantity.toString()));check(n.ok,n.ok?'':n.code,409);const w=await this.c('stock_lots').updateOne({...this.scope(a),_id:lot._id,version:lot.version},{$set:{reserved:decimal(qstr(n.balance.reserved)),updatedAt:now},$inc:{version:1}},{session:s});check(w.modifiedCount===1,'VERSION_CONFLICT',409);}
 }
 async cancelDrugBilling(a:Actor,rawId:unknown,raw:unknown,bridge?:DispensingBridge){
  const b=object(raw,['expectedVersion','reason']),ver=expected(b.expectedVersion),reason=text(b.reason,500);check(bridge,'DISPENSING_NOT_CONFIGURED',503);
  const row=await this.tx(async s=>{const r=await this.get(a,'prescription_reservations',rawId,s);
   if(r.billingState==='CANCELLED'&&r.status==='RELEASED'){check(r.cancelReason===reason&&r.cancelStaffId.equals(oid(a.staffId))&&(ver===r.cancelStartVersion||ver===Number(r.version)),'CANCEL_REPLAY_CONFLICT',409);return r;}
   check(!r.partiallyDispensed?.length,'PARTIAL_DISPENSE_REFUND_UNSUPPORTED',409);check(r.status==='RESERVED'&&r.saleQuote&&['PENDING','INVOICED','CANCEL_PENDING'].includes(r.billingState),'BILLING_NOT_CANCELLABLE',409);
   if(r.billingState==='CANCEL_PENDING'){check(r.cancelReason===reason&&r.cancelStaffId.equals(oid(a.staffId))&&(ver===r.cancelStartVersion||ver===Number(r.version)),'CANCEL_REPLAY_CONFLICT',409);return r;}
   check(Number(r.version)===ver,'VERSION_CONFLICT',409);const now=this.clock();const n=await this.c('prescription_reservations').findOneAndUpdate({...this.scope(a),_id:r._id,version:ver,status:'RESERVED',billingState:r.billingState},{$set:{billingState:'CANCEL_PENDING',cancelStartVersion:ver,cancelReason:reason,cancelStaffId:oid(a.staffId),cancelAccountId:oid(a.accountId),updatedAt:now},$inc:{version:1}},{session:s,returnDocument:'after'});check(n,'VERSION_CONFLICT',409);await this.audit(a,'prescription.cancel-requested',r._id,now,s);return n;
  });
  if(row.billingState==='CANCELLED')return asView(row);
  // No release or unlock before durable S6 cancellation. A concurrent dispense fails its local version/state check.
  const proof=cancellationProof(await bridge.cancel(row.saleQuote,a.accountId),row.saleQuote,row.invoiceId?.toHexString());
  if(proof.state!=='CANCELLED'){await this.c('prescription_reservations').updateOne({...this.scope(a),_id:row._id,billingState:'CANCEL_PENDING'},{$set:{cancelProgress:proof.state,cancelNetCollected:proof.netCollected,invoiceId:oid(proof.invoiceId),saleTotal:quoteTotal(row.saleQuote.items)}});return asView(await this.get(a,'prescription_reservations',rawId));}
  await bridge.unlock(this.rxLock(a,row));
  return this.tx(async s=>{const r=await this.get(a,'prescription_reservations',rawId,s);if(r.billingState==='CANCELLED')return asView(r);check(r.status==='RESERVED'&&r.billingState==='CANCEL_PENDING'&&(!r.invoiceId||r.invoiceId.equals(oid(proof.invoiceId))),'VERSION_CONFLICT',409);const now=this.clock();await this.releaseAllocations(a,r,now,s);
   const n=await this.c('prescription_reservations').findOneAndUpdate({...this.scope(a),_id:r._id,version:r.version,billingState:'CANCEL_PENDING'},{$set:{status:'RELEASED',billingState:'CANCELLED',...(r.fenceState!==undefined?{fenceState:'UNLOCKED'}:{}),invoiceId:oid(proof.invoiceId),saleTotal:quoteTotal(row.saleQuote.items),cancelProgress:'CANCELLED',cancelNetCollected:0,releasedAt:now,releasedBy:r.cancelStaffId,releaseReason:r.cancelReason,updatedAt:now},$inc:{version:1}},{session:s,returnDocument:'after'});check(n,'VERSION_CONFLICT',409);await this.audit(a,'prescription.cancel-complete',r._id,now,s);return asView(n);
  });
 }
 async recoverReservationFences(bridge:DispensingBridge){
  const now=this.clock(),rows=await this.c('prescription_reservations').find({status:'RESERVED',billingState:{$exists:false},$or:[{fenceState:{$in:['PENDING','RELEASING']}},{holdExpiresAt:{$type:'date',$lte:now},fenceState:'LOCKED'}]}).sort({fenceLastAttemptAt:1,_id:1}).limit(20).toArray();
  for(const r of rows){try{
   await this.c('prescription_reservations').updateOne({_id:r._id,facilityId:r.facilityId,status:'RESERVED'},{$set:{fenceLastAttemptAt:this.clock()}});
   const releasing=r.fenceState==='RELEASING';
   const a={facilityId:r.facilityId.toHexString(),staffId:(releasing?r.releaseRequestedBy:r.reservedBy).toHexString(),accountId:(releasing?r.releaseRequestedAccountId:r.reservationActorAccountId).toHexString()};
   if(releasing||canExpireHold(r.status,r.billingState,r.holdExpiresAt,now))await this.releasePrescription(a,r._id.toHexString(),{expectedVersion:Number(r.version),reason:releasing?r.releaseReason:'UNBILLED_HOLD_EXPIRED'},bridge);
   else if(r.fenceState==='PENDING')await this.ensureReservationFence(a,r,bridge);
  }catch{/* durable pending marker; next scan retries. No automatic billed cancellation. */}}
 }
 async recoverPendingBilling(bridge:DispensingBridge){
  const rows=await this.c('prescription_reservations').find({status:'RESERVED',billingState:{$in:['PENDING','CANCEL_PENDING']}}).sort({billingLastAttemptAt:1,_id:1}).limit(10).toArray();
  for(const r of rows){try{await this.c('prescription_reservations').updateOne({_id:r._id,facilityId:r.facilityId,status:'RESERVED',billingState:r.billingState},{$set:{billingLastAttemptAt:this.clock()}});
   const cancel=r.billingState==='CANCEL_PENDING';const a={facilityId:r.facilityId.toHexString(),staffId:(cancel?r.cancelStaffId:r.billingActorStaffId??r.reservedBy).toHexString(),accountId:cancel?r.cancelAccountId.toHexString():r.saleQuote.actorAccountId};
   if(cancel)await this.cancelDrugBilling(a,r._id.toHexString(),{expectedVersion:Number(r.version),reason:r.cancelReason},bridge);else await this.startDrugBilling(a,r._id.toHexString(),{expectedVersion:Number(r.version)},bridge);
  }catch{/* durable pending marker remains for retry; never auto-dispense */}}
 }
 async syncPendingDispenses(bridge:DispensingBridge){const rows=await this.c('prescription_reservations').find({status:'DISPENSED',s3Sync:'PENDING'}).sort({s3LastAttemptAt:1,_id:1}).limit(10).toArray();for(const r of rows){try{await this.c('prescription_reservations').updateOne({_id:r._id,facilityId:r.facilityId,status:'DISPENSED',s3Sync:'PENDING'},{$set:{s3LastAttemptAt:this.clock()}});await bridge.complete({facilityId:r.facilityId.toHexString(),prescriptionId:r.prescriptionId.toHexString(),reservationId:r._id.toHexString(),contentHash:r.contentHash});await this.c('prescription_reservations').updateOne({_id:r._id,facilityId:r.facilityId,status:'DISPENSED',s3Sync:'PENDING'},{$set:{s3Sync:'DONE'}});}catch{/* retry next scan */}}}
 async preview(a:Actor,raw:unknown){const b=object(raw,['warehouseId','drugId','quantity']);const warehouseId=oid(b.warehouseId),drugId=oid(b.drugId),requested=qstr(quantity(b.quantity));const now=this.clock();for(const [t,k] of [['warehouses',warehouseId],['drugs',drugId]] as const)check(await this.c(t).findOne({...this.scope(a),_id:k,status:'ACTIVE'}),'CATALOG_NOT_ACTIVE_OR_NOT_FOUND',409);const rows=await this.c('stock_lots').find({...this.scope(a),warehouseId,drugId,status:'ACTIVE',expiryDate:{$gt:toDate(vietnamDate(now))}}).sort({expiryDate:1,_id:1}).limit(10001).toArray();check(rows.length<=10000,'TOO_MANY_LOTS',409);return allocateFefo(rows.map(l=>({id:l._id.toHexString(),expiryDate:l.expiryDate.toISOString().slice(0,10),status:l.status,onHand:l.onHand.toString(),reserved:l.reserved.toString()})),requested,now);}
 async prescribingCatalog(facilityId:unknown,raw:unknown){const b=object(raw,['q','limit','ids']);const filter:Document={facilityId:oid(facilityId),status:'ACTIVE'};let limit:number;if(b.ids!==undefined){check(b.q===undefined&&b.limit===undefined&&Array.isArray(b.ids)&&b.ids.length>0&&b.ids.length<=100,'INVALID_CATALOG_QUERY');const ids=b.ids.map(oid);check(new Set(ids.map(i=>i.toHexString())).size===ids.length,'DUPLICATE_ID');filter._id={$in:ids};limit=ids.length;}else{const q=b.q===''?'':text(b.q,100);limit=integer(b.limit,1,100);const escaped=q.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');if(q)filter.$or=[{drugCode:{$regex:escaped,$options:'i'}},{displayName:{$regex:escaped,$options:'i'}},{registrationNo:{$regex:escaped,$options:'i'}},{'activeIngredients.name':{$regex:escaped,$options:'i'}}];}const rows=await this.c('drugs').find(filter).sort({displayName:1,_id:1}).limit(limit).maxTimeMS(3000).toArray();return rows.map(d=>({id:d._id.toHexString(),drugCode:d.drugCode,displayName:d.displayName,strength:d.strength,dosageForm:d.dosageForm,route:d.route,baseUnit:d.baseUnit,catalogVersion:Number(d.version),catalogSource:'S5'}));}
}
