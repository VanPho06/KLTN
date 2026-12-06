export type ActionRequirement = string | readonly string[] | null | undefined;
export const ACTION_PERMISSION_MAX_AGE_MS = 60_000;
export function allowsAction(required: ActionRequirement, permissions: readonly string[]): boolean {
  const codes = typeof required === 'string' ? [required] : required;
  return Array.isArray(codes) && codes.length > 0 && codes.every(code => typeof code === 'string' && code.length > 0 && permissions.includes(code));
}
export function currentActionPermissions(state: {status: string; data?: {accountId: string; permissions: readonly string[]}; dataUpdatedAt: number} | undefined, accountId: string | null, now: number): readonly string[] {
  if (!accountId || !state || state.status !== 'success' || !state.data || state.data.accountId !== accountId || !Number.isFinite(state.dataUpdatedAt) || now < state.dataUpdatedAt || now - state.dataUpdatedAt > ACTION_PERMISSION_MAX_AGE_MS) return [];
  return state.data.permissions;
}
export function queueActionPermission(action: string | null | undefined): string | null {
  switch (action) {
    case 'CALL_NEXT': return 'que.entry.call';
    case 'RECALL': return 'que.entry.recall';
    case 'START_SERVICE': return 'que.entry.start-service';
    case 'MARK_ABSENT': return 'que.entry.mark-absent';
    case 'COMPLETE_SERVICE': return 'que.entry.complete-service';
    case 'ENQUEUE': return 'que.entry.enqueue';
    default: return null;
  }
}
export function scheduleActionPermission(action: string | null | undefined): string | null {
  return action === 'publish' || action === 'suspend' || action === 'expire' ? `apt.schedule.${action}` : null;
}
export function slotActionPermission(action: string | null | undefined): string | null {
  return action === 'block' || action === 'unblock' || action === 'close' ? `apt.slot.${action}` : null;
}
export function appointmentActionPermission(action: string | null | undefined): string | null {
  return action === 'cancel' || action === 'reschedule' || action === 'no-show' ? `apt.appointment.${action}` : null;
}
export function invokeIfAllowed<Args extends unknown[], Result>(allowed: () => boolean, action: (...args: Args) => Result, args: Args): Result | undefined {
  if (allowed()) return action(...args);
  const event = args[0];
  if (event && typeof event === 'object' && 'preventDefault' in event && typeof event.preventDefault === 'function') event.preventDefault();
  return undefined;
}
