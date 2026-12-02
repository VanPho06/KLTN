// DTO tối thiểu phục vụ đặt lịch; không mang bệnh án, CCCD hoặc thông tin tài khoản.
export interface SchedulingPatient {
  patientId: string;
  patientCode: string;
  fullName: string;
  patientVersion: number;
}
export interface AppointmentPatientMatch { patientId: string; fullName: string; phoneHint: string | null; }
export interface SchedulingPatientRepository {
  searchForAppointments?(facilityId: string, term: string): Promise<AppointmentPatientMatch[]>;
  findEligible(facilityId: string, patientId: string): Promise<SchedulingPatient | null>;
}
