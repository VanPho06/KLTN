// Giữ danh sách READ riêng: bootstrap S2.2 không được tự cấp quyền ghi.
export const S2_CATALOG_READ_PERMISSIONS = [
  'cfg.facility.read', 'cfg.department.read', 'cfg.specialty.read', 'cfg.room.read',
] as const;
export const S2_CATALOG_WRITE_PERMISSIONS = [
  'cfg.facility.update',
  'cfg.department.create', 'cfg.department.update', 'cfg.department.set-status',
  'cfg.specialty.create', 'cfg.specialty.update', 'cfg.specialty.set-status',
  'cfg.room.create', 'cfg.room.update', 'cfg.room.set-status',
] as const;
export const S2_SERVICE_CATALOG_PERMISSIONS = [
  'cfg.service.read', 'cfg.service.create', 'cfg.service.update', 'cfg.service.set-status',
] as const;
export const S2_SCHEDULING_PERMISSIONS = [
  'apt.schedule.read', 'apt.schedule.create', 'apt.schedule.update',
  'apt.schedule.publish', 'apt.schedule.suspend', 'apt.schedule.expire',
] as const;
export const S2_SLOT_PERMISSIONS = [
  'apt.slot.read', 'apt.slot.generate', 'apt.slot.block', 'apt.slot.unblock', 'apt.slot.close',
] as const;
export const S2_APPOINTMENT_PERMISSIONS = [
  'apt.appointment.read', 'apt.appointment.create', 'apt.appointment.cancel', 'apt.appointment.no-show',
  'apt.journey.apply',
] as const;
export const S2_RESCHEDULE_PERMISSIONS = ['apt.appointment.reschedule'] as const;
export const S2_RECEPTION_PERMISSIONS = ['apt.appointment.check-in','vis.visit.read','vis.visit.close','vis.visit.cancel'] as const;
export const S2_QUEUE_PERMISSIONS = ['que.entry.read', 'que.entry.enqueue', 'que.entry.call', 'que.entry.recall', 'que.entry.mark-absent', 'que.entry.start-service'] as const;
export const S2_QUEUE_COMPLETION_PERMISSIONS = ['que.entry.complete-service'] as const;

export const S2_CATALOG_PERMISSIONS = [
  ...S2_CATALOG_READ_PERMISSIONS, ...S2_CATALOG_WRITE_PERMISSIONS, ...S2_SERVICE_CATALOG_PERMISSIONS, ...S2_SCHEDULING_PERMISSIONS,
  ...S2_SLOT_PERMISSIONS, ...S2_APPOINTMENT_PERMISSIONS,...S2_RESCHEDULE_PERMISSIONS,...S2_RECEPTION_PERMISSIONS,...S2_QUEUE_PERMISSIONS,
...S2_QUEUE_COMPLETION_PERMISSIONS] as const;
export type S2CatalogPermission = typeof S2_CATALOG_PERMISSIONS[number];
export function isS2CatalogPermission(value: unknown): value is S2CatalogPermission {
  return typeof value === 'string' && (S2_CATALOG_PERMISSIONS as readonly string[]).includes(value);
}
