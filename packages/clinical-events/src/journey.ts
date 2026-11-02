import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

/** Independent event contract. Never mutate ClinicalRecordSigned.v1. */
export const JOURNEY_EVENT_TYPE = 'JourneyClinicalPlanApproved.v1' as const;
export const JOURNEY_ROUTING_KEY = JOURNEY_EVENT_TYPE;
export const JOURNEY_QUEUE = 'shms.access.journey-clinical-plan-approved.v1';
export const JOURNEY_QUARANTINE = `${JOURNEY_QUEUE}.quarantine`;
export const JOURNEY_CONSUMER = 'access.journey-plan.v1';
export const MAX_JOURNEY_EVENT_BYTES = 16384;
export interface JourneyEventStep {
  stepId: string; specialtyId: string; serviceCode: string;
  serviceType: 'EXAM'; durationMinutes: number; resultLagMinutes: 0;
  dependsOn: string[];
}
export interface JourneyClinicalPlanApproved {
  eventId: string;
  eventType: typeof JOURNEY_EVENT_TYPE;
  schemaVersion: 'v1';
  producerService: 'clinical-service';
  aggregateType: 'JOURNEY_CLINICAL_PLAN';
  aggregateId: string;
  correlationId: string;
  occurredAt: string;
  payload: {
    facilityId: string; visitId: string; patientId: string;
    planId: string; clinicalVersion: 1; approvedBy: string;
    confirmedAt: string; steps: JourneyEventStep[];
  };
}
export class InvalidJourneyEvent extends Error {
  readonly code: string;
  constructor(code: string) { super(code); this.code=code; this.name='InvalidJourneyEvent'; }
}
function fail():never { throw new InvalidJourneyEvent('JOURNEY_EVENT_CONTRACT_INVALID'); }
function exact(v:unknown, keys:readonly string[]):Record<string,unknown> {
  if (!v || typeof v!=='object' || Array.isArray(v)) return fail();
  const row=v as Record<string,unknown>;
  if (Object.keys(row).length!==keys.length || keys.some(k=>!Object.hasOwn(row,k))) return fail();
  return row;
}
const ID=/^[a-f0-9]{24}$/;
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const STEP=/^[A-Za-z0-9_.:-]{1,64}$/;
const SERVICE=/^[A-Z0-9][A-Z0-9_-]{0,39}$/;
const CORRELATION=/^[A-Za-z0-9._:-]{1,100}$/;
function string(v:unknown, re:RegExp):string { return typeof v==='string' && re.test(v) ? v : fail(); }
function stamp(v:unknown):string {
  if (typeof v!=='string'|| !Number.isFinite(Date.parse(v)) || new Date(v).toISOString()!==v) return fail();
  return v;
}
export function parseJourneyClinicalEvent(value:unknown):JourneyClinicalPlanApproved {
  const e=exact(value,['eventId','eventType','schemaVersion','producerService','aggregateType','aggregateId','correlationId','occurredAt','payload']);
  const p=exact(e.payload,['facilityId','visitId','patientId','planId','clinicalVersion','approvedBy','confirmedAt','steps']);
  if (e.eventType!==JOURNEY_EVENT_TYPE || e.schemaVersion!=='v1' || e.producerService!=='clinical-service' ||
      e.aggregateType!=='JOURNEY_CLINICAL_PLAN' || p.clinicalVersion!==1) return fail();
  const planId=string(p.planId,ID),aggregateId=string(e.aggregateId,ID),occurredAt=stamp(e.occurredAt),confirmedAt=stamp(p.confirmedAt);
  if (planId!==aggregateId || occurredAt!==confirmedAt || !Array.isArray(p.steps) || p.steps.length<1 || p.steps.length>8) return fail();
  const ids=new Set<string>();
  const steps:JourneyEventStep[]=p.steps.map(raw=>{
    const s=exact(raw,['stepId','specialtyId','serviceCode','serviceType','durationMinutes','resultLagMinutes','dependsOn']);
    const stepId=string(s.stepId,STEP);
    if (ids.has(stepId) || s.serviceType!=='EXAM' || s.resultLagMinutes!==0 ||
        !Number.isSafeInteger(s.durationMinutes) || (s.durationMinutes as number)<1 || (s.durationMinutes as number)>240 ||
        !Array.isArray(s.dependsOn) || s.dependsOn.length>7) return fail();
    ids.add(stepId);
    const dependsOn=s.dependsOn.map(d=>string(d,STEP));
    if (new Set(dependsOn).size!==dependsOn.length) return fail();
    return {stepId,specialtyId:string(s.specialtyId,ID),serviceCode:string(s.serviceCode,SERVICE),
      serviceType:'EXAM',durationMinutes:s.durationMinutes as number,resultLagMinutes:0,dependsOn};
  });
  const byId=new Map(steps.map(s=>[s.stepId,s]));
  const color=new Map<string,number>();
  const visit=(id:string):boolean=>{
    if(color.get(id)===1)return false;if(color.get(id)===2)return true;
    const step=byId.get(id);if(!step)return false;color.set(id,1);
    for(const dep of step.dependsOn) if(!visit(dep))return false;
    color.set(id,2);return true;
  };
  if(steps.some(s=>!visit(s.stepId)))return fail();
  return {eventId:string(e.eventId,UUID),eventType:JOURNEY_EVENT_TYPE,schemaVersion:'v1',
    producerService:'clinical-service',aggregateType:'JOURNEY_CLINICAL_PLAN',aggregateId,
    correlationId:string(e.correlationId,CORRELATION),occurredAt,payload:{facilityId:string(p.facilityId,ID),
      visitId:string(p.visitId,ID),patientId:string(p.patientId,ID),planId,clinicalVersion:1,
      approvedBy:string(p.approvedBy,ID),confirmedAt,steps}};
}
export function journeyEventBytes(event:JourneyClinicalPlanApproved):Buffer {
  const bytes=Buffer.from(JSON.stringify(parseJourneyClinicalEvent(event)),'utf8');
  if(bytes.length>MAX_JOURNEY_EVENT_BYTES)throw new InvalidJourneyEvent('JOURNEY_EVENT_TOO_LARGE');
  return bytes;
}
export function journeyEventHash(event:JourneyClinicalPlanApproved):string {
  return createHash('sha256').update(journeyEventBytes(event)).digest('hex');
}
export function signJourneyEvent(bytes:Buffer,key:Buffer):string {
  return createHmac('sha256',key).update('shms:journey-clinical-plan:v1\0').update(bytes).digest('hex');
}
export function decodeSignedJourneyEvent(bytes:Buffer,signature:unknown,key:Buffer):JourneyClinicalPlanApproved {
  if(bytes.length===0||bytes.length>MAX_JOURNEY_EVENT_BYTES)throw new InvalidJourneyEvent('JOURNEY_EVENT_SIZE_INVALID');
  if(typeof signature!=='string'|| !/^[a-f0-9]{64}$/.test(signature)||
    !timingSafeEqual(Buffer.from(signature,'hex'),Buffer.from(signJourneyEvent(bytes,key),'hex')))
    throw new InvalidJourneyEvent('JOURNEY_EVENT_SIGNATURE_INVALID');
  let raw:unknown;try{raw=JSON.parse(bytes.toString('utf8'));}catch{return fail();}
  const event=parseJourneyClinicalEvent(raw);
  if(!journeyEventBytes(event).equals(bytes))throw new InvalidJourneyEvent('JOURNEY_EVENT_ENCODING_INVALID');
  return event;
}
