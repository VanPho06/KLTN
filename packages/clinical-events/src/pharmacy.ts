import {createHmac,timingSafeEqual} from 'node:crypto';
export const PHARMACY_EXCHANGE='shms.pharmacy.events.v1';
export const PHARMACY_ROUTING='PrescriptionDispensed.v1';
export const PHARMACY_QUEUE='shms.clinical.prescription-dispensed.v1';
export const PHARMACY_QUARANTINE=PHARMACY_QUEUE+'.quarantine';
export interface PharmacyDispensedEvent {eventId:string;eventType:'PrescriptionDispensed.v1';facilityId:string;prescriptionId:string;reservationId:string;contentHash:string;occurredAt:string}
const oid=/^[a-f0-9]{24}$/,hex=/^[a-f0-9]{64}$/;
export function pharmacyEventKey(v:unknown):Buffer {if(typeof v!=='string'||!hex.test(v))throw Error('INVALID_PHARMACY_EVENT_KEY');return Buffer.from(v,'hex');}
export function parsePharmacyEvent(raw:unknown):PharmacyDispensedEvent {
 if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('INVALID_PHARMACY_EVENT');
 const x=raw as Record<string,unknown>, keys=['eventId','eventType','facilityId','prescriptionId','reservationId','contentHash','occurredAt'];
 if(Object.keys(x).length!==keys.length||keys.some(k=>!Object.hasOwn(x,k))||x.eventType!==PHARMACY_ROUTING||![x.eventId,x.facilityId,x.prescriptionId,x.reservationId].every(v=>typeof v==='string'&&oid.test(v))||x.eventId!==x.reservationId||typeof x.contentHash!=='string'||!hex.test(x.contentHash)||typeof x.occurredAt!=='string'||!Number.isFinite(Date.parse(x.occurredAt))||new Date(x.occurredAt).toISOString()!==x.occurredAt)throw Error('INVALID_PHARMACY_EVENT');
 return {eventId:x.eventId as string,eventType:PHARMACY_ROUTING,facilityId:x.facilityId as string,prescriptionId:x.prescriptionId as string,reservationId:x.reservationId as string,contentHash:x.contentHash,occurredAt:x.occurredAt};
}
function mac(bytes:Buffer,key:Buffer){return createHmac('sha256',key).update('shms:pharmacy:dispensed:v1\0').update(bytes).digest();}
export function encodePharmacyEvent(event:PharmacyDispensedEvent,key:Buffer){const bytes=Buffer.from(JSON.stringify(parsePharmacyEvent(event)));return {bytes,signature:mac(bytes,key).toString('hex')};}
export function decodePharmacyEvent(bytes:Buffer,signature:unknown,key:Buffer){if(bytes.length>4096||typeof signature!=='string'||!hex.test(signature)||!timingSafeEqual(mac(bytes,key),Buffer.from(signature,'hex')))throw Error('INVALID_PHARMACY_EVENT_SIGNATURE');return parsePharmacyEvent(JSON.parse(bytes.toString('utf8')));}
