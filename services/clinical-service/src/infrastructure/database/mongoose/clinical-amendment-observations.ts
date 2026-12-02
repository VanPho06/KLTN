import { Types, type mongo, type ClientSession } from 'mongoose';
import { ClinicalError } from '../../../application/errors/clinical.error.js';
import type { ClinicalContext } from '../../../application/ports/clinical-context.port.js';
import { MAX_VISIT_OBSERVATIONS, canonicalObservationValue, observationValue, validateMeasurementTime } from '../../../domain/clinical-observation.js';
import type { ObservationCorrection } from '../../../domain/clinical-amendment-corrections.js';
import { loadObservations, canonicalObservation, validateObservation } from './clinical-observation-graph.js';
import type { ClinicalObservationDocument } from './models/clinical-observation.model.js';
export async function amendObservations(db:mongo.Db,session:ClientSession,c:ClinicalContext,previous:ClinicalObservationDocument[],commands:ObservationCorrection[],now:Date){
  if(!commands.length)return previous;
  if(!session.inTransaction())throw Error('Amendment requires transaction');
  const scope={facilityId:new Types.ObjectId(c.actor.facilityId),visitId:new Types.ObjectId(c.visit.id),patientId:new Types.ObjectId(c.visit.patientId)};
  const graph=await loadObservations(db,session,scope);
  const canonical=(rows:ClinicalObservationDocument[])=>JSON.stringify([...rows].sort((a,b)=>a._id.toHexString().localeCompare(b._id.toHexString())).map(canonicalObservation));
  if(canonical(graph.current)!==canonical(previous))throw new ClinicalError('OBSERVATION_DATA_INCONSISTENT','Sinh hiệu hiện tại không khớp bản ký; cần đối soát trước khi đính chính');
  if(graph.rows.length+commands.length>MAX_VISIT_OBSERVATIONS)throw new ClinicalError('OBSERVATION_LIMIT_REACHED','Vượt giới hạn sinh hiệu và đính chính');
  const added:ClinicalObservationDocument[]=[];
  for(const cmd of commands){
    const target=graph.current.find(x=>x._id.toHexString()===cmd.targetId);
    if(!target || target.observationType!==cmd.observationType)throw new ClinicalError('OBSERVATION_NOT_CURRENT','Sinh hiệu không thuộc phiên bản đang đính chính');
    const value=cmd.action==='CORRECT'?observationValue(target.observationType,cmd.value):target.value;
    if(cmd.action==='CORRECT'&&JSON.stringify(canonicalObservationValue(value))===JSON.stringify(canonicalObservationValue(target.value)))throw new ClinicalError('AMENDMENT_NO_CHANGE','Giá trị sinh hiệu không thay đổi');
    try{validateMeasurementTime(target.measuredAt,now,c.visit.serviceDate,c.visit.timeZone);}catch(e){throw new ClinicalError('INVALID_INPUT',e instanceof Error?e.message:'Thời điểm đo không hợp lệ');}
    const row:ClinicalObservationDocument={...target,_id:new Types.ObjectId(),value,recordedBy:new Types.ObjectId(c.actor.staffId),status:cmd.action==='CORRECT'?'CORRECTED':'ENTERED_IN_ERROR',correctionOfId:target._id,correctionReason:cmd.reason,version:0,createdAt:now,updatedAt:now};
    await validateObservation(row,scope);added.push(row);
  }
  await db.collection<ClinicalObservationDocument>('clinical_observations').insertMany(added,{session,ordered:true});
  return (await loadObservations(db,session,scope)).current;
}
