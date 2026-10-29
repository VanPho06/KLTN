import { Types, type Connection, type mongo } from "mongoose";
import type { PatientPortalDirectoryRepository, PortalDoctor } from "../../../../application/ports/patient-portal-directory.port.js";
export class MongoPatientPortalDirectoryRepository
  implements PatientPortalDirectoryRepository
{
  constructor(private readonly connection: Connection) {}
  private db() {
    const db = this.connection.db;
    if (!db || db.databaseName !== "shms_identity_patient")
      throw new Error("S1 storage unavailable");
    return db;
  }
  async patient(id: string) {
    const p = await this.db()
      .collection("patients")
      .findOne(
        { _id: new Types.ObjectId(id), status: "ACTIVE", mergedIntoId: null },
        {
          projection: {
            facilityId: 1,
            patientCode: 1,
            fullName: 1,
            version: 1,
          },
          maxTimeMS: 2000,
        },
      );
    if (!p) return null;
    if (
      !(p.facilityId instanceof Types.ObjectId) ||
      typeof p.patientCode !== "string" ||
      !p.patientCode ||
      typeof p.fullName !== "string" ||
      !p.fullName ||
      !Number.isSafeInteger(p.version) ||
      p.version < 0
    )
      throw new Error("Invalid patient storage");
    return {
      patientId: p._id.toHexString(),
      facilityId: p.facilityId.toHexString(),
      patientCode: p.patientCode,
      fullName: p.fullName,
      patientVersion: p.version,
    };
  }
  async doctors(facilityId: string, ids: string[]) {
    const rows = await this.db()
      .collection("staff")
      .find(
        {
          _id: { $in: ids.map((v) => new Types.ObjectId(v)) },
          facilityId: new Types.ObjectId(facilityId),
          jobType: "DOCTOR",
          status: "ACTIVE",
        },
        {
          projection: {
            staffCode: 1,
            fullName: 1,
            departmentId: 1,
            specialtyIds: 1,
            version: 1,
          },
          maxTimeMS: 2000,
        },
      )
      .limit(100)
      .toArray();
    return rows.map((d) => this.toPortalDoctor(d));
  }

  // [DYNAMIC_DIRECTORY] S1 trả nhân viên DOCTOR/ACTIVE theo từng trang cho S2.
  async listDoctors(facilityId: string, page: number, limit: number) {
    const rows = await this.db()
      .collection("staff")
      .find(
        {
          facilityId: new Types.ObjectId(facilityId),
          jobType: "DOCTOR",
          status: "ACTIVE",
        },
        {
          projection: {
            staffCode: 1,
            fullName: 1,
            departmentId: 1,
            specialtyIds: 1,
            version: 1,
          },
          maxTimeMS: 2000,
        },
      )
      .sort({ staffCode: 1, _id: 1 })
      .skip((page - 1) * limit)
      .limit(limit + 1)
      .toArray();
    return {
      items: rows.slice(0, limit).map((d) => this.toPortalDoctor(d)),
      page,
      limit,
      hasMore: rows.length > limit,
    };
  }

  // [DYNAMIC_DIRECTORY] Dùng chung phép kiểm tra và projection công khai.
  private toPortalDoctor(d: mongo.WithId<mongo.Document>): PortalDoctor {
    if (
      typeof d.staffCode !== "string" ||
      typeof d.fullName !== "string" ||
      !Array.isArray(d.specialtyIds) ||
      !d.specialtyIds.every((v: unknown) => v instanceof Types.ObjectId) ||
      !Number.isSafeInteger(d.version) ||
      d.version < 0 ||
      (d.departmentId !== null && !(d.departmentId instanceof Types.ObjectId))
    )
      throw new Error("Invalid doctor storage");
    return {
      practitionerId: d._id.toHexString(),
      staffCode: d.staffCode,
      fullName: d.fullName,
      departmentId: d.departmentId?.toHexString() ?? null,
      specialtyIds: d.specialtyIds.map((v: Types.ObjectId) =>
        v.toHexString(),
      ),
      staffVersion: d.version,
    };
  }
}
