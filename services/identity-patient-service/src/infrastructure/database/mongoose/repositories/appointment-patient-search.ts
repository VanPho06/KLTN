import { Types, type Connection } from 'mongoose';
import type { AppointmentPatientMatch } from '../../../../application/ports/scheduling-patient.repository.js';
const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const foldName = (value: string) => value.normalize('NFD').replace(/\p{Diacritic}/gu,'').replace(/[đĐ]/g,'d').toLowerCase().trim().replace(/\s+/g,' ');
export function phoneTerms(term: string): string[] {
  const compact=term.replace(/[\s().-]/g,'');
  if (!/^\+?\d{2,15}$/.test(compact)) return [];
  const out=new Set([compact]);
  if (/^0\d{9}$/.test(compact)) { out.add('+84'+compact.slice(1)); out.add('84'+compact.slice(1)); }
  if (/^\+?84\d{9}$/.test(compact)) { const tail=compact.replace(/^\+?84/,''); out.add('0'+tail);out.add('84'+tail);out.add('+84'+tail); }
  return [...out];
}
export function maskedMatch(phone: string, terms: string[]): string | null {
  const value=phone.replace(/[^0-9+]/g,'');
  const term=terms.find(t=>value.includes(t));
  if (!term) return null;
  const start=value.indexOf(term);
  // Reveal the actual matching fragment and last 4 digits, not unrelated digits.
  return Array.from(value,(c,i)=>i>=value.length-4||(i>=start&&i<start+term.length)?c:'•').join('');
}
export async function searchAppointmentPatients(connection: Connection, facilityId: string, term: string): Promise<AppointmentPatientMatch[]> {
  const db=connection.db;
  if(!db || db.databaseName!=='shms_identity_patient')throw Error('IAM database unavailable');
  const normalized=foldName(term), terms=phoneTerms(term);
  const patterns=terms.map(t=>new RegExp(escapeRegex(t)));
  const conditions: Record<string,unknown>[]=[];
  if(normalized)conditions.push({normalizedFullName:new RegExp(escapeRegex(normalized))});
  // Historical appointments remain searchable even if the patient was subsequently deactivated/merged.
  const pipeline: Record<string,unknown>[]=[{$match:{facilityId:new Types.ObjectId(facilityId)}}];
  if(patterns.length){
    conditions.push({contacts:{$elemMatch:{type:'PHONE',normalizedValue:{$in:patterns}}}});
    pipeline.push({$lookup:{from:'user_accounts',localField:'_id',foreignField:'patientId',pipeline:[{$match:{accountType:'PATIENT',phone:{$in:patterns}}},{$project:{_id:0,phone:1}},{$limit:1}],as:'matchedAccounts'}});
    conditions.push({'matchedAccounts.0':{$exists:true}});
  }
  if(!conditions.length)return [];
  pipeline.push({$match:{$or:conditions}},{$limit:1001},{$project:{_id:1,fullName:1,contacts:1,matchedAccounts:1}});
  const rows=await db.collection('patients').aggregate(pipeline,{maxTimeMS:3000}).toArray();
  return rows.map(row=>{
    if(!(row._id instanceof Types.ObjectId)||typeof row.fullName!=='string'||!row.fullName.trim()||row.fullName.length>200)throw Error('Invalid patient storage');
    let hint:string|null=null;
    if(terms.length){
      for(const c of Array.isArray(row.contacts)?row.contacts:[]){if(c?.type==='PHONE'&&typeof c.normalizedValue==='string'){hint=maskedMatch(c.normalizedValue,terms);if(hint)break;}}
      const phone=row.matchedAccounts?.[0]?.phone;
      if(!hint&&typeof phone==='string')hint=maskedMatch(phone,terms);
    }
    return {patientId:row._id.toHexString(),fullName:row.fullName,phoneHint:hint};
  });
}
