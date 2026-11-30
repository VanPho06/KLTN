/** UI visibility only. Backend still enforces permission, scope, clinical role and resource ownership. */
const requirements: Readonly<Record<string, readonly string[]>> = {
  '/dashboard': [],
  '/accounts': ['iam.staff.read'],
  '/settings': ['cfg.facility.read'],
  '/settings/departments': ['cfg.department.read'],
  '/settings/specialties': ['cfg.specialty.read'],
  '/settings/rooms': ['cfg.room.read'],
  '/settings/services': ['cfg.service.read'],
  '/scheduling/schedules': ['apt.schedule.read'],
  '/scheduling/slots': ['apt.slot.read'],
  '/scheduling/ai-preview': ['apt.schedule.read'],
  '/scheduling/ai-proposals': ['apt.schedule.read', 'apt.appointment.read'],
  '/appointments': ['apt.appointment.read'],
  '/reception': ['apt.appointment.read', 'vis.visit.read'],
  '/queue': ['que.entry.read'],
  '/nursing': ['cln.nursing.read'],
  '/examinations': ['cln.record.read'],
  '/journeys/ai': ['vis.visit.read'],
  '/laboratory': ['dia.order.read'],
  '/payments': ['bil.invoice.read'],
  '/reports': ['bil.report.read'],
  // Online consultation has no registered permission yet.
};
export const settingsPaths = ['/settings','/settings/departments','/settings/specialties','/settings/rooms','/settings/services'];
export function canOpenStaffPath(path: string, permissions: readonly string[]): boolean {
  if (path === '/laboratory') return ['dia.order.read','dia.catalog.read','dia.result.doctor-read'].some(code => permissions.includes(code));
  if (path === '/pharmacy') return ['pha.reservation.read','pha.inventory.read','pha.catalog.read'].some(code => permissions.includes(code));
  if (path === '/payments') return ['bil.invoice.read','bil.charge.read','bil.price.read'].some(code => permissions.includes(code));
  const required = Object.hasOwn(requirements, path) ? requirements[path] : undefined;
  return required !== undefined && required.every(code => permissions.includes(code));
}
