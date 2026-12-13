import {Types,type Connection} from 'mongoose';
import type {PatientDirectory} from '../../../../application/ports/patient-portal.port.js';
import {jsonResult,type PatientHistoryRepository,type HistoryRequest} from '../../../../application/ports/patient-history.port.js';
import {missing,unavailable,pageResult,owns,type PatientScope} from '../../../../domain/patient-history.policy.js';
import type {VisitRecord} from '../models/visit.model.js';
export class MongoPatientHistoryRepository implements PatientHistoryRepository {
 constructor(private readonly connection:Connection,private readonly directory:PatientDirectory){}
 async read(c:PatientScope,r:HistoryRequest){
  const db=this.connection.db;if(!db||db.databaseName!=='shms_access')throw unavailable();
  const filter={facilityId:new Types.ObjectId(c.facilityId),patientId:new Types.ObjectId(c.patientId),...(r.id?{_id:new Types.ObjectId(r.id)}:{})};
  const rows=await db.collection<VisitRecord & {_id:Types.ObjectId}>('visits').find(filter,{maxTimeMS:5000}).sort({createdAt:-1,_id:-1}).skip(r.id?0:(r.query.page-1)*r.query.limit).limit(r.id?1:r.query.limit+1).toArray();
  if(r.id&&!rows.length)throw missing();
  if(rows.some(v=>!owns(c,String(v.facilityId),String(v.patientId))||(r.id&&String(v._id)!==r.id)))throw unavailable();
  const doctors=await this.directory.doctors(c.facilityId,[...new Set(rows.map(v=>String(v.assignment.doctorId)))]);
  const specialtyIds=[...new Set(rows.map(v=>String(v.assignment.specialtyId)))];
  const specialties=await db.collection('specialties').find({facilityId:filter.facilityId,_id:{$in:specialtyIds.map(x=>new Types.ObjectId(x))}},{projection:{name:1},maxTimeMS:3000}).toArray();
  const items=rows.map(v=>({id:String(v._id),visitCode:v.visitCode,serviceDate:v.serviceDate,serviceName:v.serviceSnapshot.name,doctorName:doctors.find(d=>d.practitionerId===String(v.assignment.doctorId))?.fullName??null,specialtyName:specialties.find(s=>String(s._id)===String(v.assignment.specialtyId))?.name??null,status:v.status,checkedInAt:v.reception.checkedInAt.toISOString(),clinicallyCompletedAt:v.clinicallyCompletedAt?.toISOString()??null,closedAt:v.closedAt?.toISOString()??null,cancelledAt:v.cancelledAt?.toISOString()??null}));
  return jsonResult(r.id?items[0]:pageResult(items,r.query));
 }
}
