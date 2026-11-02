import { Types, type Connection } from 'mongoose';
import type { ClinicalDoctorRepository } from '../../../../application/ports/clinical-doctor.repository.js';
export class MongoClinicalDoctorRepository implements ClinicalDoctorRepository {
  constructor(private readonly connection: Connection) {}
  async isActiveNurse(accountId: string, staffId: string, facilityId: string): Promise<boolean> {
    return this.isActiveJob(accountId, staffId, facilityId, 'NURSE');
  }
  async isActiveDoctor(accountId: string, staffId: string, facilityId: string): Promise<boolean> {
    return this.isActiveJob(accountId, staffId, facilityId, 'DOCTOR');
  }
  private async isActiveJob(accountId: string, staffId: string, facilityId: string, jobType: 'NURSE' | 'DOCTOR'): Promise<boolean> {
    const db = this.connection.db;
    if (!db || db.databaseName !== 'shms_identity_patient') throw new Error('IAM storage not ready');
    if (![accountId,staffId,facilityId].every(v => /^[a-f0-9]{24}$/i.test(v))) return false;
    return Boolean(await db.collection('staff').findOne({
      _id: new Types.ObjectId(staffId), userAccountId: new Types.ObjectId(accountId),
      facilityId: new Types.ObjectId(facilityId), status: 'ACTIVE', jobType,
    }, { projection: { _id: 1 }, maxTimeMS: 2000 }));
  }
}
