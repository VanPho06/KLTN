import { Types, type mongo } from 'mongoose';

// Filter by the specialty's department, not the doctor's administrative department.
// Keep inactive specialties available for historical queries. Empty intersection => no rows.
export async function departmentSpecialtyIds(db: mongo.Db, facilityId: string, departmentId: string, specialtyId?: string): Promise<Types.ObjectId[]> {
  return db.collection<{ _id: Types.ObjectId; facilityId: Types.ObjectId; departmentId: Types.ObjectId }>('specialties').distinct('_id', {
    facilityId: new Types.ObjectId(facilityId),
    departmentId: new Types.ObjectId(departmentId),
    ...(specialtyId ? { _id: new Types.ObjectId(specialtyId) } : {}),
  }, { maxTimeMS: 2000 });
}
