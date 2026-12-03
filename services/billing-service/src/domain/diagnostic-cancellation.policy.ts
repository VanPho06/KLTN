export interface Line {chargeId:string;amount:number;sourceType:string;}
export interface CancellationCredit {cancellationId:string;chargeId:string;amount:number;refundedAmount:number;}
export interface CancellationPending {cancellationId:string;chargeId:string;amount:number;requestedAmount:number;refundedAmount:number;wasPaid:boolean;status:'WAITING_REFUND'|'RECONCILIATION_REQUIRED';}
export interface CancellationInvoice {
 items:readonly Line[];grossTotal:number;netTotal:number;discountTotal:number;adjustmentTotal:number;collectedAmount:number;refundedAmount:number;
 diagnosticCredits?:readonly CancellationCredit[];diagnosticCancellation?:CancellationPending|null;
}
const valid=(n:number)=>Number.isSafeInteger(n)&&n>=0&&n<=1e12;
const sum=(a:readonly number[])=>{let n=0;for(const x of a){if(!valid(x)||!valid(n+x))throw Error('CANCELLATION_MONEY_INVALID');n+=x;}return n;};
// Proportional invoice discount by original gross, largest remainder, deterministic chargeId tie-break.
export function allocateNet(items:readonly Line[],discount:number){
 if(items.length<1||items.length>500||new Set(items.map(x=>x.chargeId)).size!==items.length)throw Error('CANCELLATION_ITEMS_INVALID');
 const gross=sum(items.map(x=>x.amount));if(!valid(discount)||discount>gross)throw Error('CANCELLATION_DISCOUNT_INVALID');
 if(gross===0)return new Map(items.map(x=>[x.chargeId,0]));
 const g=BigInt(gross),d=BigInt(discount);
 const rows=items.map(x=>({id:x.chargeId,amount:x.amount,discount:Number(BigInt(x.amount)*d/g),rem:BigInt(x.amount)*d%g}));
 let rest=discount-sum(rows.map(x=>x.discount));
 rows.sort((a,b)=>a.rem===b.rem?(a.id<b.id?-1:a.id>b.id?1:0):a.rem>b.rem?-1:1);
 for(const row of rows)if(rest>0){row.discount++;rest--;}
 if(rest!==0)throw Error('CANCELLATION_ROUNDING_INVALID');
 return new Map(rows.map(x=>[x.id,x.amount-x.discount]));
}
export function planCancellation(i:CancellationInvoice,chargeId:string){
 const item=i.items.find(x=>x.chargeId===chargeId);
 if(!item||item.sourceType!=='DIAGNOSTIC'||i.diagnosticCancellation)throw Error('CANCELLATION_LINE_INVALID');
 const credits=i.diagnosticCredits??[];
 if(new Set(credits.map(x=>x.chargeId)).size!==credits.length||new Set(credits.map(x=>x.cancellationId)).size!==credits.length||credits.some(x=>!i.items.some(y=>y.chargeId===x.chargeId&&y.sourceType==='DIAGNOSTIC')||x.refundedAmount>x.amount)||credits.some(x=>x.chargeId===chargeId))throw Error('CANCELLATION_CREDIT_INVALID');
 const gross=sum(i.items.map(x=>x.amount)),discount=i.discountTotal;
 const amounts=allocateNet(i.items,discount),creditTotal=sum(credits.map(x=>x.amount));
 if(!valid(i.collectedAmount)||!valid(i.refundedAmount)||i.refundedAmount>i.collectedAmount||i.grossTotal!==gross||i.adjustmentTotal!==-creditTotal||i.refundedAmount!==sum(credits.map(x=>x.refundedAmount))||i.netTotal!==gross-discount-creditTotal||credits.some(x=>amounts.get(x.chargeId)!==x.amount))throw Error('CANCELLATION_RECONCILIATION_REQUIRED');
 const amount=amounts.get(chargeId)!;
 const retainedTotal=i.netTotal-amount,netCollected=i.collectedAmount-i.refundedAmount;
 if(!valid(retainedTotal)||netCollected>i.netTotal)throw Error('CANCELLATION_MONEY_INVALID');
 const retained=i.items.filter(x=>x.chargeId!==chargeId&&!credits.some(c=>c.chargeId===x.chargeId));
 if(retainedTotal===0&&retained.some(x=>x.sourceType==='DIAGNOSTIC'))throw Error('CANCELLATION_ZERO_RETAINED_DIAGNOSTIC');
 const requiredRefund=Math.max(0,netCollected-retainedTotal);
 // Under retained-first allocation, residual collection is the amount attributable to the cancelled service.
 if(requiredRefund>amount||requiredRefund>netCollected)throw Error('CANCELLATION_REFUND_LIMIT');
 return {amount,requiredRefund,retainedTotal,allocatedPaid:requiredRefund,remainingDue:Math.max(0,retainedTotal-netCollected)};
}
export function remainingRefund(p:CancellationPending,held:number){
 if(p.status!=='WAITING_REFUND'||!valid(p.amount)||!valid(p.requestedAmount)||!valid(p.refundedAmount)||!valid(held)||p.requestedAmount>p.amount||held<p.refundedAmount||held>p.requestedAmount)throw Error('CANCELLATION_REFUND_LIMIT');
 return p.requestedAmount-held;
}
