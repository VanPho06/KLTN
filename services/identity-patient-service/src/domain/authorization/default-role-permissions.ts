import type { PermissionCode } from './permission-registry.js';
// Explicit allowlists. A manager is assigned the base profession role separately.
// No prefix wildcard; a future permission is denied until reviewed.
const catalog = ['cfg.facility.read','cfg.department.read','cfg.specialty.read','cfg.room.read','cfg.service.read'] as const;
const config = ['cfg.facility.update','cfg.department.create','cfg.department.update','cfg.department.set-status','cfg.specialty.create','cfg.specialty.update','cfg.specialty.set-status','cfg.room.create','cfg.room.update','cfg.room.set-status','cfg.service.create','cfg.service.update','cfg.service.set-status'] as const;
const staff = ['iam.staff.read','iam.staff.create','iam.staff.update'] as const;
const scheduling = ['apt.schedule.read','apt.schedule.create','apt.schedule.update','apt.schedule.publish','apt.schedule.suspend','apt.schedule.expire','apt.slot.read','apt.slot.generate','apt.slot.block','apt.slot.unblock','apt.slot.close'] as const;
const queue = ['que.entry.read','que.entry.enqueue','que.entry.call','que.entry.recall','que.entry.mark-absent'] as const;
export const DEFAULT_ROLE_PERMISSIONS = {
 ADMIN:[...staff,'iam.staff.lock','iam.staff.unlock','iam.role.read','iam.role.manage','iam.role.assign','iam.role.revoke',...catalog,...config,'apt.schedule.read'],
 MANAGER:['pat.patient.read','pat.patient.history.read',...staff,'iam.role.read',...catalog,...config,...scheduling,'apt.appointment.read','vis.visit.read','vis.visit.close','que.entry.read','vis.reception.overview','dia.catalog.read','pha.catalog.read','pha.inventory.read','pha.cost.read','bil.price.read','bil.price.manage','bil.charge.read','bil.invoice.read','bil.report.read'],
 RECEPTIONIST:['pat.patient.read','pat.patient.create','pat.patient.update','pat.patient.history.read','pat.patient.portal.manage',...catalog,'apt.schedule.read','apt.slot.read','apt.appointment.read','apt.appointment.create','apt.journey.apply','apt.appointment.cancel','apt.appointment.reschedule','apt.appointment.no-show','apt.appointment.check-in','vis.visit.read','vis.visit.close','vis.visit.cancel',...queue],
 RECEPTION_MANAGER:['vis.reception.overview'],
 DOCTOR:[...catalog,'apt.schedule.read','apt.appointment.read','vis.visit.read','apt.journey.apply',...queue,'que.entry.start-service','que.entry.complete-service',
  'cln.nursing.review','cln.observation.read','cln.observation.record','cln.observation.correct','cln.observation.void','cln.record.open','cln.record.read','cln.record.update-draft','cln.record.sign','cln.record.amend','cln.history.read','cln.diagnosis.read','cln.diagnosis.write','cln.alert.read','cln.alert.create','cln.alert.update','cln.alert.verify','cln.alert.resolve','cln.alert.void','cln.diagnostic.read','cln.diagnostic.write-draft','cln.diagnostic.issue','cln.diagnostic.cancel','cln.prescription.read','cln.prescription.write-draft','cln.prescription.sign','cln.prescription.replace','cln.prescription.revoke','dia.result.doctor-read','dia.result.acknowledge'],
 CLINICAL_MANAGER:['vis.department.overview'],
 NURSE:[...catalog,'apt.schedule.read','vis.visit.read','que.entry.read','cln.nursing.read','cln.nursing.write'],
 NURSING_MANAGER:['vis.nursing.overview'],
 DIAGNOS:['dia.catalog.read','dia.order.read','dia.task.accept','dia.task.perform','dia.result.write','cfg.room.read','cfg.service.read'],
 MANAGER_DIAGNOS:['dia.catalog.manage','dia.result.release','dia.result.amend'],
 PHARMACIST:['pha.catalog.read','pha.inventory.read','pha.receipt.manage','pha.reservation.read','pha.reservation.manage','pha.billing.manage','pha.dispense.manage'],
 PHARMACY_MANAGER:['pha.catalog.manage','pha.inventory.manage','pha.receipt.post','pha.cost.read'],
 CASHIER:['vis.visit.read','bil.price.read','bil.charge.read','bil.charge.create','bil.invoice.read','bil.invoice.manage','bil.payment.collect','bil.discount.request','bil.refund.request','bil.refund.complete'],
 BILLING_MANAGER:['bil.discount.approve','bil.refund.approve','bil.adjustment.apply','bil.report.read','bil.integration.manage'],
} as const satisfies Record<string, readonly PermissionCode[]>;
export type DefaultRoleCode = keyof typeof DEFAULT_ROLE_PERMISSIONS;
export const DEFAULT_ROLE_NAMES: Record<DefaultRoleCode,string> = {
 ADMIN:'Quản trị viên',MANAGER:'Quản lý cơ sở',RECEPTIONIST:'Lễ tân',RECEPTION_MANAGER:'Trưởng tiếp nhận',DOCTOR:'Bác sĩ',CLINICAL_MANAGER:'Trưởng khoa',NURSE:'Điều dưỡng',NURSING_MANAGER:'Điều dưỡng trưởng',DIAGNOS:'Kỹ thuật viên CLS',MANAGER_DIAGNOS:'Trưởng CLS',PHARMACIST:'Dược sĩ',PHARMACY_MANAGER:'Trưởng kho thuốc',CASHIER:'Thu ngân',BILLING_MANAGER:'Trưởng thu ngân'
};
export const DEFAULT_ROLE_CODES=Object.keys(DEFAULT_ROLE_PERMISSIONS) as DefaultRoleCode[];
export const ROLE_JOB: Record<DefaultRoleCode,string> = {ADMIN:'ADMIN',MANAGER:'MANAGER',RECEPTIONIST:'RECEPTIONIST',RECEPTION_MANAGER:'RECEPTIONIST',DOCTOR:'DOCTOR',CLINICAL_MANAGER:'DOCTOR',NURSE:'NURSE',NURSING_MANAGER:'NURSE',DIAGNOS:'TECHNICIAN',MANAGER_DIAGNOS:'TECHNICIAN',PHARMACIST:'PHARMACIST',PHARMACY_MANAGER:'PHARMACIST',CASHIER:'CASHIER',BILLING_MANAGER:'CASHIER'};
export const MANAGER_BASE: Partial<Record<DefaultRoleCode,DefaultRoleCode>> = {RECEPTION_MANAGER:'RECEPTIONIST',CLINICAL_MANAGER:'DOCTOR',NURSING_MANAGER:'NURSE',MANAGER_DIAGNOS:'DIAGNOS',PHARMACY_MANAGER:'PHARMACIST',BILLING_MANAGER:'CASHIER'};
export function defaultRoleScope(code:DefaultRoleCode):'FACILITY'|'DEPARTMENT' {return code==='CLINICAL_MANAGER'?'DEPARTMENT':'FACILITY';}
export function samePermissions(a:readonly string[],b:readonly string[]) {return a.length===b.length&&new Set(a).size===a.length&&a.every(p=>b.includes(p));}
