import type { OccupancyInput, OccupancySchedule } from '../../domain/journey/journey-resource-occupancy.policy.js';
import type { PatientAvailabilityEvidence } from '../../domain/journey/patient-availability.policy.js';

/** S2-only read model. Caller supplies trusted S2 snapshot candidate tuples. */
export interface JourneyResourceOccupancyRepository {
  readDay(
    facilityId: string,
    serviceDate: string,
    schedules: readonly (OccupancySchedule & {roomVersion: number})[],
    patientScope?: {visitId:string; now:string},
  ): Promise<Pick<OccupancyInput,'slots'|'queues'|'queueHistories'|'visits'|'appointments'> & {patientAvailability?:PatientAvailabilityEvidence}>;
}
