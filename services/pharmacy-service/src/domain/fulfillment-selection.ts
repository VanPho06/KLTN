import {check,id,object,quantity,qstr} from './policy.js';
export type Selection={lotId:string;quantity:string};
export function selections(raw:unknown):Selection[]{
 check(Array.isArray(raw)&&raw.length>0&&raw.length<=1000,'INVALID_LOT_SELECTION');
 const rows=raw.map(x=>{const b=object(x,['lotId','quantity']);return{lotId:id(b.lotId),quantity:qstr(quantity(b.quantity))};});
 check(new Set(rows.map(x=>x.lotId)).size===rows.length,'DUPLICATE_LOT_SELECTION');return rows.sort((a,b)=>a.lotId.localeCompare(b.lotId));
}
export function subtractSelection(remaining:readonly Selection[], requested:readonly Selection[]){
 const map=new Map(remaining.map(x=>[x.lotId,quantity(x.quantity)]));
 check(map.size===remaining.length,'STOCK_INCONSISTENT',409);
 for(const x of requested){const available=map.get(x.lotId),n=quantity(x.quantity);check(available!==undefined&&available>=n,'DISPENSE_EXCEEDS_RESERVED',409);map.set(x.lotId,available-n);}
 return [...map].filter(([,n])=>n>0n).map(([lotId,n])=>({lotId,quantity:qstr(n)}));
}
export function literalPattern(v:string){return v.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');}
