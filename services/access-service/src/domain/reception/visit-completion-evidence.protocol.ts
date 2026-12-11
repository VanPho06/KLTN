/** Visit Completion V2 evidence protocol. Copied verbatim to each service: no shared DB. */
export const ID=/^[a-f0-9]{24}$/;
export const HASH=/^[a-f0-9]{64}$/;
export const ITEM=/^[A-Za-z0-9_-]{1,128}$/;
export const CAP=500;
export type Obj=Record<string,unknown>;
export const obj=(v:unknown):Obj=>{if(!v||typeof v!=='object'||Array.isArray(v))throw Error('INVALID_EVIDENCE_OBJECT');return v as Obj;};
export const requireThat=(yes:unknown,code='INVALID_EVIDENCE'):void=>{if(!yes)throw Error(code);};
export const str=(v:unknown,pattern:RegExp):string=>{requireThat(typeof v==='string'&&pattern.test(v));return v as string;};
export const integer=(v:unknown):number=>{requireThat(typeof v==='number'&&Number.isSafeInteger(v)&&v>=0&&v<=2147483647);return v as number;};
export const bool=(v:unknown):boolean=>{requireThat(typeof v==='boolean');return v as boolean;};
export const iso=(v:unknown):string=>{requireThat(typeof v==='string'&&v.length===24&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v);return v as string;};
export const nullableId=(v:unknown)=>v===null?null:str(v,ID);
export const nullableHash=(v:unknown)=>v===null?null:str(v,HASH);
export function list<T>(v:unknown,parse:(row:unknown)=>T,cap=CAP):T[]{requireThat(Array.isArray(v)&&v.length<=cap,'EVIDENCE_LIMIT');return (v as unknown[]).map(parse);}
export function unique<T>(v:T[],key:(row:T)=>string):T[]{requireThat(new Set(v.map(key)).size===v.length,'EVIDENCE_DUPLICATE');return v;}
export const oneOf=<T extends string>(v:unknown,values:readonly T[]):T=>{requireThat(typeof v==='string'&&values.includes(v as T));return v as T;};
export interface Binding {facilityId:string;visitId:string;patientId:string;doctorId:string;requesterAccountId:string;serviceId:string;clinicalRecordId:string;signedVersionId:string;signedAt:string;checkedInAt:string;visitVersion:number;visitStatus:'CLINICALLY_COMPLETED'|'CLOSED'}
export function binding(v:unknown):Binding{
 const b=obj(v);requireThat(Object.keys(b).length===12,'INVALID_BINDING');
 const out={facilityId:str(b.facilityId,ID),visitId:str(b.visitId,ID),patientId:str(b.patientId,ID),doctorId:str(b.doctorId,ID),requesterAccountId:str(b.requesterAccountId,ID),serviceId:str(b.serviceId,ID),clinicalRecordId:str(b.clinicalRecordId,ID),signedVersionId:str(b.signedVersionId,ID),signedAt:iso(b.signedAt),checkedInAt:iso(b.checkedInAt),visitVersion:integer(b.visitVersion),visitStatus:oneOf(b.visitStatus,['CLINICALLY_COMPLETED','CLOSED'] as const)};
 requireThat(Date.parse(out.signedAt)>=Date.parse(out.checkedInAt),'INVALID_BINDING_TIME');return out;
}
export const sameBinding=(a:Binding,b:Binding)=>JSON.stringify(binding(a))===JSON.stringify(binding(b));
export type SourceOrder={orderId:string;contentHash:string;items:{itemId:string;serviceId:string;resolution:'RELEASED'|'CANCELLED'|'PENDING';resultVersionId:string|null;resultHash:string|null;cancellationId:string|null;settlementStatus:string|null}[]};
export type Rx={id:string;status:'DRAFT'|'SIGNED'|'REVOKED';version:number;contentHash:string|null;demoOnly:boolean;itemCount:number;fenceStatus:'NONE'|'LOCKED'|'DISPENSED'|'UNLOCKED';fenceReservationId:string|null;fenceHash:string|null};
export type Task={id:string;orderId:string;itemId:string;serviceId:string;status:string;requiresPayment:boolean;paymentStatus:string;resultVersionId:string|null;resultHash:string|null;cancellationId:string|null};
export type Reservation={id:string;prescriptionId:string;prescriptionVersion:number;contentHash:string;status:string;billingState:string|null;s3Sync:string|null;invoiceId:string|null;partial:boolean;quote:{drugId:string;amount:number}[]};
export type Charge={id:string;sourceType:string;sourceId:string;sourceLineId:string|null;serviceId:string;status:string;invoiceId:string|null;amount:number};
export type Invoice={id:string;status:string;balanceDue:number;netTotal:number;collectedAmount:number;refundedAmount:number};
export type Cancellation={sourceId:string;sourceLineId:string;serviceId:string;status:string};
export type EvidenceBase={contractVersion:2;scope:string;binding:Binding;checkedAt:string;blockers:string[]};
export type Clinical=EvidenceBase&{orders:SourceOrder[];prescriptions:Rx[]};
export type Diagnostics=EvidenceBase&{orders:{orderId:string;contentHash:string}[];tasks:Task[]};
export type Pharmacy=EvidenceBase&{reservations:Reservation[]};
export type Finance=EvidenceBase&{financialReady:boolean;charges:Charge[];invoices:Invoice[];cancellations:Cancellation[]};
const code=(v:unknown)=>str(v,/^[A-Z0-9_]{1,100}$/);
const nullableCode=(v:unknown)=>v===null?null:code(v);
const item=(v:unknown)=>str(v,ITEM);
const money=(v:unknown)=>{requireThat(typeof v==='number'&&Number.isSafeInteger(v)&&v>=0&&v<=1000000000000);return v as number;};
const pair=(a:string,b:string)=>a+':'+b;
function base(raw:unknown,b:Binding,scope:string):EvidenceBase{const x=obj(raw);requireThat(x.contractVersion===2&&x.scope===scope&&sameBinding(binding(x.binding),b),'EVIDENCE_BINDING_MISMATCH');return {contractVersion:2,scope,binding:b,checkedAt:iso(x.checkedAt),blockers:unique(list(x.blockers,code,100),s=>s)};}
export function parseClinical(raw:unknown,b:Binding):Clinical{const x=obj(raw);const orders=unique(list(x.orders,o=>{const r=obj(o);return {orderId:str(r.orderId,ID),contentHash:str(r.contentHash,HASH),items:unique(list(r.items,v=>{const i=obj(v);return {itemId:item(i.itemId),serviceId:str(i.serviceId,ID),resolution:oneOf(i.resolution,['RELEASED','CANCELLED','PENDING'] as const),resultVersionId:nullableId(i.resultVersionId),resultHash:nullableHash(i.resultHash),cancellationId:nullableId(i.cancellationId),settlementStatus:nullableCode(i.settlementStatus)};},100),i=>i.itemId)};}),o=>o.orderId);requireThat(orders.every(o=>o.items.length>0)&&orders.reduce((n,o)=>n+o.items.length,0)<=CAP,'EVIDENCE_LIMIT');
 const prescriptions=unique(list(x.prescriptions,o=>{const r=obj(o);return {id:str(r.id,ID),status:oneOf(r.status,['DRAFT','SIGNED','REVOKED'] as const),version:integer(r.version),contentHash:nullableHash(r.contentHash),demoOnly:bool(r.demoOnly),itemCount:integer(r.itemCount),fenceStatus:oneOf(r.fenceStatus,['NONE','LOCKED','DISPENSED','UNLOCKED'] as const),fenceReservationId:nullableId(r.fenceReservationId),fenceHash:nullableHash(r.fenceHash)};},100),r=>r.id);return {...base(raw,b,'S3_EVIDENCE_V2'),orders,prescriptions};}
export function parseDiagnostics(raw:unknown,b:Binding):Diagnostics{const x=obj(raw);return {...base(raw,b,'S4_EVIDENCE_V2'),orders:unique(list(x.orders,o=>{const r=obj(o);return {orderId:str(r.orderId,ID),contentHash:str(r.contentHash,HASH)};}),o=>o.orderId),tasks:unique(list(x.tasks,o=>{const r=obj(o);return {id:str(r.id,ID),orderId:str(r.orderId,ID),itemId:item(r.itemId),serviceId:str(r.serviceId,ID),status:code(r.status),requiresPayment:bool(r.requiresPayment),paymentStatus:code(r.paymentStatus),resultVersionId:nullableId(r.resultVersionId),resultHash:nullableHash(r.resultHash),cancellationId:nullableId(r.cancellationId)};}),t=>pair(t.orderId,t.itemId))};}
export function parsePharmacy(raw:unknown,b:Binding):Pharmacy{const x=obj(raw);return {...base(raw,b,'S5_EVIDENCE_V2'),reservations:unique(list(x.reservations,o=>{const r=obj(o);return {id:str(r.id,ID),prescriptionId:str(r.prescriptionId,ID),prescriptionVersion:integer(r.prescriptionVersion),contentHash:str(r.contentHash,HASH),status:code(r.status),billingState:nullableCode(r.billingState),s3Sync:nullableCode(r.s3Sync),invoiceId:nullableId(r.invoiceId),partial:bool(r.partial),quote:unique(list(r.quote,q=>{const v=obj(q);return {drugId:str(v.drugId,ID),amount:money(v.amount)};},100),q=>q.drugId)};},100),r=>r.id)};}
export function parseFinance(raw:unknown,b:Binding):Finance{const x=obj(raw);return {...base(raw,b,'S6_EVIDENCE_V2'),financialReady:bool(x.financialReady),charges:unique(list(x.charges,o=>{const r=obj(o);return {id:str(r.id,ID),sourceType:code(r.sourceType),sourceId:str(r.sourceId,ID),sourceLineId:r.sourceLineId===null?null:item(r.sourceLineId),serviceId:str(r.serviceId,ID),status:code(r.status),invoiceId:nullableId(r.invoiceId),amount:money(r.amount)};},1000),r=>r.id),invoices:unique(list(x.invoices,o=>{const r=obj(o);return {id:str(r.id,ID),status:code(r.status),balanceDue:money(r.balanceDue),netTotal:money(r.netTotal),collectedAmount:money(r.collectedAmount),refundedAmount:money(r.refundedAmount)};},100),r=>r.id),cancellations:unique(list(x.cancellations,o=>{const r=obj(o);return {sourceId:str(r.sourceId,ID),sourceLineId:item(r.sourceLineId),serviceId:str(r.serviceId,ID),status:code(r.status)};},1000),r=>pair(r.sourceId,r.sourceLineId))};}
