import { createHash } from 'node:crypto';
import type { ResearchScenario } from './build-journey-preview-scenario.js';
import type { BusyInterval, PatientAvailabilityEvidence } from '../../domain/journey/patient-availability.policy.js';
const ID=/^[a-f0-9]{24}$/;
function check(ok:unknown,code:string):asserts ok{if(!ok)throw new Error(code);}
/** A virtual SCHEDULE resource per patient/visit works in BOTH existing solvers, no Python schema change.
 * Keep the original D/R/W resources so patient conflicts cannot weaken physical resource constraints.
 */
export function attachPatientAvailability(scenario:ResearchScenario,proofs:ReadonlyMap<string,unknown>,facilityId:string,day:string,nowLocal:string):ResearchScenario{
  check(ID.test(facilityId)&&scenario.anchorLocal===`${day}T00:00:00+07:00`&&scenario.horizonMinutes===1440,'PATIENT_AVAILABILITY_SCOPE_INVALID');
  const now=Date.parse(nowLocal);check(Number.isFinite(now)&&proofs.size===scenario.patients.length,'PATIENT_AVAILABILITY_MISSING');
  const resources=[...scenario.resources],patientIds=new Set<string>();
  const patients=scenario.patients.map(patient=>{
    const visitId=patient.id.startsWith('V:')?patient.id.slice(2):'';
    const raw=proofs.get(visitId);
    check(ID.test(visitId)&&raw&&typeof raw==='object'&&!Array.isArray(raw),'PATIENT_AVAILABILITY_MISSING');
    const proof=raw as PatientAvailabilityEvidence;
    check(proof.schemaVersion==='shms.ai.patient-availability.v1'&&proof.complete===true&&proof.facilityId===facilityId&&proof.serviceDate===day&&
      proof.visitId===visitId&&typeof proof.patientId==='string'&&ID.test(proof.patientId)&&!patientIds.has(proof.patientId),'PATIENT_AVAILABILITY_BINDING_INVALID');
    patientIds.add(proof.patientId);
    const captured=Date.parse(proof.capturedAt);
    check(Number.isFinite(captured)&&captured<=now&&now-captured<=120000,'PATIENT_AVAILABILITY_STALE');
    check(Array.isArray(proof.busyIntervals)&&proof.busyIntervals.length<=100,'PATIENT_AVAILABILITY_LIMIT');
    let last=0;const busyIntervals:BusyInterval[]=proof.busyIntervals.map(x=>{
      check(x&&Number.isInteger(x.start)&&Number.isInteger(x.end)&&x.start>=last&&x.start<x.end&&x.end<=1440,'PATIENT_AVAILABILITY_INTERVAL_INVALID');
      last=x.end;return {start:x.start,end:x.end};
    });
    const id=`P:${visitId}`;
    check(!resources.some(r=>r.id===id),'PATIENT_AVAILABILITY_DUPLICATE_RESOURCE');
    resources.push({id,kind:'SCHEDULE',windows:[{start:0,end:1440}],busyIntervals});
    return {...patient,steps:patient.steps.map(step=>({...step,resourceBundles:step.resourceBundles.map(bundle=>{
      check(bundle.resourceIds.length===3&&!bundle.resourceIds.includes(id),'PATIENT_AVAILABILITY_BUNDLE_INVALID');
      return {...bundle,resourceIds:[...bundle.resourceIds,id]};
    })}))};
  });
  const digest=createHash('sha256').update(JSON.stringify({original:scenario.scenarioId,resources,patients})).digest('hex').slice(0,16).toUpperCase();
  return {...scenario,scenarioId:`LIVE_PREVIEW_${digest}`,resources,patients};
}
