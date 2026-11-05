import type { OccupancyInput, OccupancySchedule } from '../../domain/journey/journey-resource-occupancy.policy.js';

/** S2-only read model. Caller supplies trusted S2 snapshot candidate tuples. */
export interface JourneyResourceOccupancyRepository {
  readDay(
    facilityId: string,
    serviceDate: string,
    schedules: readonly (OccupancySchedule & {roomVersion: number})[],
  ): Promise<Pick<OccupancyInput,'slots'|'queues'|'visits'|'appointments'>>;
}
