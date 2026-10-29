export interface SchedulingPractitioner {
  practitionerId: string; staffCode: string; fullName: string;
  departmentId: string|null; specialtyIds: string[]; staffVersion: number;
}
export interface SchedulingPractitionerQuery {page: number; limit: number; q?: string; specialtyId?: string;}
export interface SchedulingPractitionerRepository {
  list(facilityId: string, query: SchedulingPractitionerQuery): Promise<{items: SchedulingPractitioner[]; page: number; limit: number; hasMore: boolean}>;
  findEligible(facilityId: string, practitionerId: string, specialtyId: string): Promise<SchedulingPractitioner|null>;
}
