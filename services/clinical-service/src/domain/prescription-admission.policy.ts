/** Operational window for initiating a local pharmacy reservation, not a statutory prescription expiration. */
export function admissionDays(raw:string|undefined):number|null {
 if(raw===undefined||raw==='')return null;
 if(!/^[1-9][0-9]{0,3}$/.test(raw)||Number(raw)>3650)throw Error('INVALID_PHARMACY_RX_MAX_AGE_DAYS');
 return Number(raw);
}
export function canAdmitPrescription(signedAt:unknown,now:Date,days:number|null):boolean {
 if(!(signedAt instanceof Date)||!Number.isFinite(+signedAt)||!Number.isFinite(+now)||+signedAt>+now)return false;
 return days===null||+now<+signedAt+days*86400000;
}
