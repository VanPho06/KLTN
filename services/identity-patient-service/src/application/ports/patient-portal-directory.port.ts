export interface PortalPatient {
  patientId: string;
  facilityId: string;
  patientCode: string;
  fullName: string;
  patientVersion: number;
}
export interface PortalDoctor {
  practitionerId: string;
  staffCode: string;
  fullName: string;
  departmentId: string | null;
  specialtyIds: string[];
  staffVersion: number;
}
export interface PatientPortalDirectoryRepository {
  patient(id: string): Promise<PortalPatient | null>;
  doctors(facilityId: string, ids: string[]): Promise<PortalDoctor[]>;
  /** [DYNAMIC_DIRECTORY] Đọc bác sĩ S1 ACTIVE theo cơ sở, không phụ thuộc .env. */
  listDoctors(facilityId: string, page: number, limit: number): Promise<{
    items: PortalDoctor[];
    page: number;
    limit: number;
    hasMore: boolean;
  }>;
}
