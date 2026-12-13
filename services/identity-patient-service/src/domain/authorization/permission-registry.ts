// Các quyền IAM đầu tiên. Bổ sung mã mới khi triển khai nghiệp vụ tương ứng.
export const S1_IAM_PERMISSION = [
  'iam.staff.read',
  'iam.staff.create',
  'iam.role.read',
  'iam.role.manage',
  'iam.role.assign',
  'iam.role.revoke',
] as const;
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
export const S3_PERMISSION_CODES = [
  'cln.nursing.read', 'cln.nursing.write', 'cln.nursing.review',
  'cln.diagnosis.read','cln.record.amend','cln.diagnostic.issue','cln.diagnostic.cancel','cln.diagnostic.read','cln.diagnostic.write-draft','cln.prescription.replace','cln.prescription.revoke',
  'cln.prescription.sign','cln.prescription.read','cln.prescription.write-draft','cln.diagnosis.write','cln.history.read','cln.record.open','cln.record.read','cln.record.update-draft',
  'cln.record.sign','cln.observation.read','cln.observation.record','cln.observation.correct','cln.observation.void','iam.staff.update','iam.staff.lock','iam.staff.unlock',
  'cln.alert.read','cln.alert.create','cln.alert.update','cln.alert.verify','cln.alert.resolve','cln.alert.void',
] as const;
export const S4_PERMISSIONS = [
  'dia.catalog.read',
  'dia.catalog.manage',

  'dia.order.read',

  'dia.task.accept',
  'dia.task.perform',

  'dia.result.write',
  'dia.result.release',
  'dia.result.amend',
  'dia.result.doctor-read',
  'dia.result.acknowledge',
] as const;
export const S5_PERMISSION_CODES = ['pha.catalog.read', 'pha.catalog.manage', 'pha.inventory.read','pha.inventory.manage', 'pha.receipt.manage', 'pha.receipt.post', 'pha.cost.read', 'pha.reservation.read', 'pha.reservation.manage','pha.billing.manage','pha.dispense.manage'] as const;
export const S6_PERMISSION_CODES = [
  'bil.price.read', 'bil.price.manage',
  'bil.charge.read', 'bil.charge.create',
  'bil.invoice.read', 'bil.invoice.manage', 'bil.payment.collect',
  'bil.discount.request', 'bil.discount.approve',
  'bil.refund.request', 'bil.refund.approve', 'bil.refund.complete',
  'bil.adjustment.apply', 'bil.report.read', 'bil.integration.manage',
] as const;
export const SUPERVISION_PERMISSIONS = ['vis.department.overview','vis.reception.overview','vis.nursing.overview'] as const;
export const PATIENT_PROFILE_PERMISSIONS = ['pat.patient.read','pat.patient.create','pat.patient.update','pat.patient.history.read','pat.patient.portal.manage'] as const;
export const PERMISSION_CODES = [...PATIENT_PROFILE_PERMISSIONS,...SUPERVISION_PERMISSIONS,...S1_IAM_PERMISSION,...S2_CATALOG_READ_PERMISSIONS, ...S2_CATALOG_WRITE_PERMISSIONS, 
  ...S2_SERVICE_CATALOG_PERMISSIONS,...S2_SCHEDULING_PERMISSIONS,...S2_SLOT_PERMISSIONS,...S2_APPOINTMENT_PERMISSIONS,...S2_RESCHEDULE_PERMISSIONS,
...S2_RECEPTION_PERMISSIONS,...S2_QUEUE_PERMISSIONS,...S2_QUEUE_COMPLETION_PERMISSIONS, ...S3_PERMISSION_CODES, ...S4_PERMISSIONS, ...S5_PERMISSION_CODES, ...S6_PERMISSION_CODES] as const;

export type PermissionCode = (typeof PERMISSION_CODES)[number];

export function isPermissionCode(value: unknown): value is PermissionCode {
   return typeof value === 'string' && (PERMISSION_CODES as readonly string[]).includes(value);
}
