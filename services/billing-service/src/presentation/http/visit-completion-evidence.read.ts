import type { BillingStore } from '../../application/ports/store.port.js';
import { readVisitFinancialSummary } from '../../application/usecases/visit-financial-summary.read.js';
import type { Binding } from './visit-completion-evidence.protocol.js';
export async function readBillingCompletionEvidence(store:BillingStore|undefined,b:Binding){
 if(!store)throw Error('S6_STORE_UNAVAILABLE');
 // Trusted internal read. No account impersonation or public permission grant; the helper only uses facilityId.
 const s=await readVisitFinancialSummary(store,{facilityId:b.facilityId},{id:b.visitId,facilityId:b.facilityId,patientId:b.patientId,serviceId:b.serviceId,status:b.visitStatus,mode:'IN_PERSON',checkedInAt:b.checkedInAt,description:''},true,'VISIT');
 if(!s.sourceEvidence)throw Error('S6_SOURCE_EVIDENCE_MISSING');
 return {financialScope:'VISIT' as const,blockers:[...new Set([...s.blockers,...s.mismatches])],financialReady:s.financialReady,...s.sourceEvidence};
}
