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
  '/patients': ['pat.patient.read'],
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
export function canOpenStaffPath(path: string, permissions: readonly string[], clinicalDepartmentIds:readonly string[]=[]): boolean {
  const has=(...codes:string[])=>codes.some(code=>permissions.includes(code));
  if(path==='/reports')return has('bil.report.read')||['vis.reception.overview','apt.appointment.read','apt.slot.read'].every(p=>permissions.includes(p))||clinicalDepartmentIds.length>0;
  if(path==='/supervision')return clinicalDepartmentIds.length>0||has('vis.reception.overview','vis.nursing.overview');
  if(path==='/reception')return permissions.includes('apt.appointment.read')&&permissions.includes('vis.visit.read')&&has('apt.appointment.check-in');
  if(path==='/accounts')return permissions.includes('iam.staff.read')&&has('iam.staff.create','iam.staff.update','iam.staff.lock','iam.staff.unlock','iam.role.read');
  if(settingsPaths.includes(path)&&!permissions.some(p=>p.startsWith('cfg.')&&['.create','.update','.set-status'].some(s=>p.endsWith(s))))return false;
  if(path==='/journeys/ai')return permissions.includes('vis.visit.read')&&has('cln.record.read','apt.journey.apply');
  if(path==='/scheduling/ai-preview'&&!has('apt.schedule.create'))return false;
  if(path==='/scheduling/ai-proposals'&&!has('apt.appointment.create'))return false;
  if (path === '/laboratory') return ['dia.order.read','dia.catalog.read','dia.result.doctor-read'].some(code => permissions.includes(code));
  if (path === '/pharmacy') return ['pha.reservation.read','pha.inventory.read','pha.catalog.manage'].some(code => permissions.includes(code));
  if (path === '/payments') return ['bil.invoice.read','bil.charge.read','bil.price.manage'].some(code => permissions.includes(code));
  const required = Object.hasOwn(requirements, path) ? requirements[path] : undefined;
  return required !== undefined && required.every(code => permissions.includes(code));
}
