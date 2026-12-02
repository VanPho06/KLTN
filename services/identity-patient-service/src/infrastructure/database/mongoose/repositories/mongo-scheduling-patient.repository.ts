import { Types, type Connection } from 'mongoose';
import type { SchedulingPatient, SchedulingPatientRepository } from '../../../../application/ports/scheduling-patient.repository.js';
import { searchAppointmentPatients } from './appointment-patient-search.js';
export class MongoSchedulingPatientRepository implements SchedulingPatientRepository {
  constructor(private readonly connection: Connection) {}
  async searchForAppointments(facilityId: string, term: string) {
    return searchAppointmentPatients(this.connection, facilityId, term);
  }
  async findEligible(facilityId: string, patientId: string): Promise<SchedulingPatient | null> {
    const db = this.connection.db;
    if (!db || db.databaseName !== 'shms_identity_patient') throw new Error('IAM database unavailable');
    // patients là dữ liệu của chính S1. Không đọc MongoDB của service S2.
    const row = await db.collection('patients').findOne({
      _id: new Types.ObjectId(patientId), facilityId: new Types.ObjectId(facilityId),
      status: 'ACTIVE', mergedIntoId: null,
    }, { projection: { _id: 1, patientCode: 1, fullName: 1, version: 1 }, maxTimeMS: 2000 });
    if (!row) return null;
    if (!(row._id instanceof Types.ObjectId) || typeof row.patientCode !== 'string' || !row.patientCode.trim() || row.patientCode.length > 100 ||
      typeof row.fullName !== 'string' || !row.fullName.trim() || row.fullName.length > 200 ||
      !Number.isSafeInteger(row.version) || row.version < 0 || row.version > 2147483647) throw new Error('Invalid patient storage');
    return { patientId: row._id.toHexString(), patientCode: row.patientCode, fullName: row.fullName, patientVersion: row.version };
  }
}
