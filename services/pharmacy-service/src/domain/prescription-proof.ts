import {check,id,object,text,quantity,qstr,expected} from './policy.js';
export type PrescriptionProof = ReturnType<typeof parseProof>;
export function parseProof(raw:unknown,facilityId:string,prescriptionId:string){
 const b=object(raw,['contractVersion','facilityId','prescriptionId','patientId','visitId','prescriptionNo','status','version','contentHash','demoOnly','items']);
 check(b.contractVersion===1&&b.status==='SIGNED'&&b.demoOnly===false&&b.facilityId===facilityId&&b.prescriptionId===prescriptionId,'PRESCRIPTION_PROOF_INVALID',409);
 check(typeof b.contentHash==='string'&&/^[a-f0-9]{64}$/.test(b.contentHash),'PRESCRIPTION_PROOF_INVALID',409);
 check(Array.isArray(b.items)&&b.items.length>0&&b.items.length<=100,'PRESCRIPTION_PROOF_INVALID',409);
 const items=b.items.map(x=>{const i=object(x,['itemId','drugId','quantity','unit','catalogSource']);check(i.catalogSource==='S5','PRESCRIPTION_PROOF_INVALID',409);return{itemId:text(i.itemId,100),drugId:id(i.drugId),quantity:qstr(quantity(i.quantity)),unit:text(i.unit,100)};});
 check(new Set(items.map(i=>i.itemId)).size===items.length,'PRESCRIPTION_PROOF_INVALID',409);
 const totals=new Map<string,{drugId:string;unit:string;quantity:string}>();
 for(const i of items){const p=totals.get(i.drugId);check(!p||p.unit===i.unit,'UNIT_MISMATCH',409);totals.set(i.drugId,{drugId:i.drugId,unit:i.unit,quantity:qstr(quantity(i.quantity)+(p?quantity(p.quantity):0n))});}
 return {facilityId,prescriptionId,patientId:id(b.patientId),visitId:id(b.visitId),prescriptionNo:text(b.prescriptionNo,100),version:expected(b.version),contentHash:b.contentHash,items,totals:[...totals.values()].sort((a,b)=>a.drugId.localeCompare(b.drugId))};
}
