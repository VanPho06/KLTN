// DTO tối thiểu phục vụ đặt lịch; không mang bệnh án, CCCD hoặc thông tin tài khoản.
export interface SchedulingPatient {
  patientId: string;
  patientCode: string;
  fullName: string;
  patientVersion: number;
}
export interface SchedulingPatientRepository {
  findEligible(facilityId: string, patientId: string): Promise<SchedulingPatient | null>;
}
