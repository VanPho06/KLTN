import { useQueryClient } from '@tanstack/react-query';
import { useAuth } from './AuthContext';
import { useStaffAccess } from './staff-access';
import { allowsAction, currentActionPermissions, invokeIfAllowed, type ActionRequirement } from './action-access-policy';

/** UI convenience only: S1 and the resource-owning backend remain authoritative. */
export function useActionAccess() {
  const { session } = useAuth();
  const accountId = session.status === 'authenticated' ? session.account.accountId : null;
  const access = useStaffAccess();
  const qc = useQueryClient();
  const canNow = (required: ActionRequirement): boolean => {
    if (!accountId) return false;
    const state = qc.getQueryState<{accountId: string; permissions: string[]}>(['iam','self-permissions',accountId]);
    return allowsAction(required, currentActionPermissions(state, accountId, Date.now()));
  };
  return {
    can: (required: ActionRequirement) => access.ready && canNow(required),
    canNow,
    protect: <Args extends unknown[], Result>(required: ActionRequirement, action: (...args: Args) => Result) =>
      (...args: Args): Result | undefined => invokeIfAllowed(() => canNow(required), action, args),
  };
}
