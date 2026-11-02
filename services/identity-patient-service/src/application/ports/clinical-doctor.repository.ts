export interface ClinicalDoctorRepository {
  isActiveDoctor(accountId: string, staffId: string, facilityId: string): Promise<boolean>;
  isActiveNurse(accountId: string, staffId: string, facilityId: string): Promise<boolean>;
}
