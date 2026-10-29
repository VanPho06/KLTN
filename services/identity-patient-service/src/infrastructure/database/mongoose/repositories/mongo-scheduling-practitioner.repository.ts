import { Types, type Connection, type mongo } from 'mongoose';
import type { SchedulingPractitionerRepository, SchedulingPractitionerQuery, SchedulingPractitioner } from '../../../../application/ports/scheduling-practitioner.repository.js';
const projection = {_id:1,staffCode:1,fullName:1,departmentId:1,specialtyIds:1,version:1};
function view(r: mongo.Document): SchedulingPractitioner {
  if (!(r._id instanceof Types.ObjectId) || typeof r.staffCode !== 'string' || r.staffCode.length>100 || typeof r.fullName !== 'string' || r.fullName.length>200 ||
      (r.departmentId !== null && !(r.departmentId instanceof Types.ObjectId)) || !Array.isArray(r.specialtyIds) || r.specialtyIds.length>100 ||
      !r.specialtyIds.every((v: unknown)=>v instanceof Types.ObjectId) || !Number.isSafeInteger(r.version) || r.version<0) throw new Error('Invalid practitioner storage');
  return {practitionerId:r._id.toHexString(),staffCode:r.staffCode,fullName:r.fullName,departmentId:r.departmentId?.toHexString() ?? null,
    specialtyIds:r.specialtyIds.map((v:Types.ObjectId)=>v.toHexString()),staffVersion:r.version};
}
export class MongoSchedulingPractitionerRepository implements SchedulingPractitionerRepository {
  constructor(private readonly connection: Connection) {}
  private collection() {
    const db = this.connection.db;
    if (!db || db.databaseName !== 'shms_identity_patient') throw new Error('IAM database unavailable');
    return db.collection('staff');
  }
  async list(facilityId: string, query: SchedulingPractitionerQuery) {
    const filter: mongo.Filter<mongo.Document> = {facilityId:new Types.ObjectId(facilityId),jobType:'DOCTOR',status:'ACTIVE'};
    if (query.specialtyId) filter.specialtyIds = new Types.ObjectId(query.specialtyId);
    if (query.q) {const re = new RegExp(query.q.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'i');filter.$or=[{staffCode:re},{fullName:re}];}
    const rows = await this.collection().find(filter,{projection,maxTimeMS:2000}).sort({staffCode:1,_id:1}).skip((query.page-1)*query.limit).limit(query.limit+1).toArray();
    return {items:rows.slice(0,query.limit).map(view),page:query.page,limit:query.limit,hasMore:rows.length>query.limit};
  }
  async findEligible(facilityId: string, practitionerId: string, specialtyId: string) {
    const row = await this.collection().findOne({_id:new Types.ObjectId(practitionerId),facilityId:new Types.ObjectId(facilityId),jobType:'DOCTOR',status:'ACTIVE',specialtyIds:new Types.ObjectId(specialtyId)},{projection,maxTimeMS:2000});
    return row ? view(row) : null;
  }
}
