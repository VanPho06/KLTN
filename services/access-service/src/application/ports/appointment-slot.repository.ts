import type { PlannedSlot, SlotStatus, SlotDateRange } from '../../domain/scheduling/appointment-slot.js';
import type { ScheduleMode } from '../../domain/scheduling/doctor-schedule.js';
import type { CatalogActor } from './catalog-authorization.port.js';
import type { PractitionerView } from './doctor-schedule.repository.js';
export interface AppointmentSlotView {
  id: string; facilityId: string; scheduleId: string; scheduleVersion: number;
  practitionerId: string; specialtyId: string; roomId: string|null; mode: ScheduleMode;
  startAt: string; endAt: string; capacity: number; reservedCount: number; remainingCapacity: number;
  status: SlotStatus; version: number; createdAt: string; updatedAt: string;
}
export interface GenerateSlotsCommand extends SlotDateRange {scheduleId: string; expectedScheduleVersion: number; idempotencyKey: string;}
export interface GenerationSummary extends SlotDateRange {
  generationId: string; scheduleId: string; scheduleVersion: number; timeZone: string;
  generatedAt: string; createdCount: number; existingCount: number; skippedPastCount: number; totalCandidateCount: number;
}
export interface GenerationResult {summary: GenerationSummary; replayed: boolean;}
export interface AppointmentSlotQuery {
  fromAt: Date; toAt: Date; page: number; limit: number; futureOnly: boolean;
  departmentId?: string; scheduleId?: string; practitionerId?: string; specialtyId?: string; status?: SlotStatus; mode?: ScheduleMode;
}
export interface SlotStatusCommand {slotId: string; action: 'BLOCK'|'UNBLOCK'|'CLOSE'; expectedVersion: number; reason: string;}
export type SlotPreviewAvailability =
  | { state: 'NEW' }
  | { state: 'EXISTING'; existingSlotId: string; existingStatus: SlotStatus; remainingCapacity: number }
  | { state: 'CONFLICT'; conflictCode: 'SLOT_CONFLICT' | 'SLOT_DATA_INCONSISTENT' };
export interface AppointmentSlotRepository {
  previewAvailability(facilityId: string, scheduleId: string, expectedVersion: number, slots: PlannedSlot[]): Promise<SlotPreviewAvailability[]>;
  replay(actor: CatalogActor, command: GenerateSlotsCommand): Promise<GenerationResult|null>;
  generate(actor: CatalogActor, command: GenerateSlotsCommand, doctor: PractitionerView, correlationId: string): Promise<GenerationResult>;
  list(facilityId: string, query: AppointmentSlotQuery): Promise<{items: AppointmentSlotView[];page: number;limit: number;hasMore: boolean}>;
  findById(facilityId: string, id: string): Promise<AppointmentSlotView|null>;
  setStatus(actor: CatalogActor, command: SlotStatusCommand, doctor: PractitionerView|null, correlationId: string): Promise<{item: AppointmentSlotView;changed: boolean}>;
}
