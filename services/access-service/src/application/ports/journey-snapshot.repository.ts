/** S2-only consistency snapshot port. S1 and S3 data MUST be obtained via service contracts, never Mongo cross-DB reads. */
export interface JourneyQueueState {
  id: string; visitId: string; roomId: string; doctorId: string;
  ticketNumber: number; status: string; active: boolean; version: number;
}
export interface JourneyDoctorScheduleState {
  id: string; practitionerId: string; specialtyId: string; roomId: string | null;
  status: string; version: number; timeZone: string;
  weeklyWindows: {dayOfWeek:number;startMinute:number;endMinute:number;mode:string}[];
  exceptions: {date:string;startMinute:number;endMinute:number;type:string}[];
}
export interface JourneySnapshotState {
  timeZone: string;
  request: {
    id:string;visitId:string;patientId:string;serviceDate:string;status:string;
    primarySpecialtyId:string;specialtyIds:string[];
    clinicalOrdersApproved:boolean;requestHash:string;version:number;
  };
  visit: {
    id:string;patientId:string;serviceDate:string;status:string;mode:string;version:number;
    checkedInAt:string|null;doctorId:string;roomId:string|null;specialtyId:string;
    durationMinutes:number;
  };
  specialties: {id:string;departmentId:string;name:string;status:string;version:number}[];
  queues: JourneyQueueState[];
  schedules: JourneyDoctorScheduleState[];
  rooms: {id:string;departmentId:string|null;roomType:string;status:string;version:number}[];
  services: {id:string;specialtyId:string|null;serviceType:string;durationMinutes:number;status:string;version:number}[];
}
export interface JourneySnapshotRepository {
  readS2State(facilityId: string, visitId: string): Promise<JourneySnapshotState>;
}
