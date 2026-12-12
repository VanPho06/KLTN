/** The fence is separate from inventory status and billing state. Legacy rows have no fenceState. */
export function canStartBilling(fenceState:unknown,expiresAt:unknown,now:Date):boolean {
 if(fenceState!==undefined&&fenceState!=='LOCKED')return false;
 if(expiresAt===undefined||expiresAt===null)return true;
 return expiresAt instanceof Date&&Number.isFinite(+expiresAt)&&Number.isFinite(+now)&&+now<+expiresAt;
}
export function unbilledHoldMinutes(raw:string|undefined):number|null {
 if(raw===undefined||raw==='')return null;
 if(!/^[1-9][0-9]{0,4}$/.test(raw)||Number(raw)>10080)throw Error('INVALID_PHARMACY_UNBILLED_HOLD_MINUTES');
 return Number(raw);
}
export function holdExpiry(now:Date,minutes:number|null):Date|null {
 if(minutes===null)return null;
 if(!Number.isFinite(+now)||!Number.isSafeInteger(minutes)||minutes<1||minutes>10080)throw Error('INVALID_HOLD_EXPIRY');
 return new Date(+now+minutes*60000);
}
export function canExpireHold(status:unknown,billingState:unknown,expiresAt:unknown,now:Date):boolean {
 return status==='RESERVED'&&billingState===undefined&&expiresAt instanceof Date&&Number.isFinite(+expiresAt)&&Number.isFinite(+now)&&+expiresAt<=+now;
}
