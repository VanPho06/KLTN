export type DiagnosticStaffRole =
  'DOCTOR' | 'TECHNICIAN';

export interface DiagnosticStaffReference {
  staffId: string;
  facilityId: string;
  jobType: DiagnosticStaffRole;
  status: 'ACTIVE';
}

export interface DiagnosticStaffDirectoryPort {
  findEligible(
    facilityId: string,
    staffId: string,
    role: DiagnosticStaffRole
  ): Promise<DiagnosticStaffReference | null>;
}