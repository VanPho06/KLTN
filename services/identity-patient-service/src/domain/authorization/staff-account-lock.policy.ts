export type LockAction = 'LOCK' | 'UNLOCK';
export type LoginStatus = 'ACTIVE' | 'LOCKED';
const ordinaryJobs = ['DOCTOR','NURSE','RECEPTIONIST','TECHNICIAN','CASHIER','PHARMACIST','OTHER'];
const knownStaffStatuses = ['ACTIVE','ON_LEAVE','INACTIVE'];
export function loginTransition(status: unknown, action: LockAction): LoginStatus | null {
  if(action==='LOCK' && status==='ACTIVE') return 'LOCKED';
  if(action==='UNLOCK' && status==='LOCKED') return 'ACTIVE';
  return null;
}
export function lockTargetAllowed(actorId: string, targetId: string, job: string, staffStatus: string): boolean {
  return actorId!==targetId && ordinaryJobs.includes(job) && knownStaffStatuses.includes(staffStatus);
}
export function protectedRole(roleCode: unknown, permissions: unknown): boolean {
  return typeof roleCode!=='string' || !roleCode || ['ADMIN','MANAGER'].includes(roleCode) || !Array.isArray(permissions) || permissions.some(p=>typeof p!=='string'||(p.startsWith('iam.')&&!p.endsWith('.read')));
}
export function lockVersionValid(v: unknown): v is number {
  return typeof v==='number' && Number.isSafeInteger(v) && v>=0 && v<Number.MAX_SAFE_INTEGER;
}
export function lockReasonValid(v: unknown): v is string {
  return typeof v==='string' && v.trim().length>=3 && v.trim().length<=500 && !/[\u0000-\u001f\u007f]/u.test(v);
}
