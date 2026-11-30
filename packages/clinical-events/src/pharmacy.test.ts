import test from 'node:test';
import assert from 'node:assert/strict';
import {encodePharmacyEvent,decodePharmacyEvent,parsePharmacyEvent,pharmacyEventKey,type PharmacyDispensedEvent} from './pharmacy.js';
const event:PharmacyDispensedEvent={eventId:'1'.repeat(24),eventType:'PrescriptionDispensed.v1',facilityId:'2'.repeat(24),prescriptionId:'3'.repeat(24),reservationId:'1'.repeat(24),contentHash:'a'.repeat(64),occurredAt:'2026-11-30T00:00:00.000Z'};
const key=pharmacyEventKey('b'.repeat(64));
test('pharmacy event exact signed round trip',()=>{const e=encodePharmacyEvent(event,key);assert.deepEqual(decodePharmacyEvent(e.bytes,e.signature,key),event);});
test('pharmacy event rejects tampered content and wrong key',()=>{const e=encodePharmacyEvent(event,key);assert.throws(()=>decodePharmacyEvent(Buffer.from(e.bytes.toString().replace('2'.repeat(24),'4'.repeat(24))),e.signature,key));assert.throws(()=>decodePharmacyEvent(e.bytes,e.signature,pharmacyEventKey('c'.repeat(64))));});
test('pharmacy event rejects unknown fields, invalid binding and timestamp',()=>{for(const x of [{...event,paid:true},{...event,eventId:'4'.repeat(24)},{...event,occurredAt:'2026-11-30'},{...event,eventType:'PaymentConfirmed.v1'}])assert.throws(()=>parsePharmacyEvent(x));});
test('pharmacy event rejects bad signature format and oversized bytes',()=>{const e=encodePharmacyEvent(event,key);assert.throws(()=>decodePharmacyEvent(e.bytes,'aa',key));assert.throws(()=>decodePharmacyEvent(Buffer.alloc(4097),e.signature,key));assert.throws(()=>pharmacyEventKey('x'.repeat(64)));});
