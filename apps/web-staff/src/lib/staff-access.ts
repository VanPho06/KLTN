import { useQuery } from '@tanstack/react-query';
import { useAuth } from './AuthContext';
import { authenticatedGateway } from './auth.api';
import { canOpenStaffPath } from './staff-access-policy';

type StaffAccess = {
  accountId: string; staffId: string; facilityId: string; scope: 'FACILITY';
  permissions: string[]; observedAt: string; clinicalDepartmentIds?:string[];
};
const id = /^[a-f0-9]{24}$/i;
export async function readStaffAccess(accountId: string, signal?: AbortSignal): Promise<StaffAccess> {
  const response = await authenticatedGateway.get<unknown>('/auth/me/permissions', { signal });
  const raw = response.data as { data?: Partial<StaffAccess> } | null;
  const data = raw?.data;
  if (!data || data.accountId !== accountId || data.scope !== 'FACILITY' ||
      typeof data.staffId !== 'string' || !id.test(data.staffId) ||
      typeof data.facilityId !== 'string' || !id.test(data.facilityId) ||
      !Array.isArray(data.permissions) || !data.permissions.every(p => typeof p === 'string') ||
      (data.clinicalDepartmentIds!==undefined&&(!Array.isArray(data.clinicalDepartmentIds)||!data.clinicalDepartmentIds.every(v=>typeof v==='string'&&id.test(v)))) ||
      typeof data.observedAt !== 'string' || !Number.isFinite(Date.parse(data.observedAt))) {
    throw new Error('Phản hồi quyền IAM không hợp lệ');
  }
  return data as StaffAccess;
}
export function useStaffAccess() {
  const { session } = useAuth();
  const accountId = session.status === 'authenticated' ? session.account.accountId : null;
  const query = useQuery({
    queryKey: ['iam', 'self-permissions', accountId],
    queryFn: ({signal}) => readStaffAccess(accountId!, signal),
    enabled: accountId !== null,
    retry: false,
    staleTime: 30_000,
    refetchInterval: 30_000,
    refetchOnWindowFocus: 'always',
  });
  const ready = accountId !== null && query.isSuccess && query.data.accountId === accountId;
  const permissions = ready && query.data ? query.data.permissions : [];
  const clinicalDepartmentIds=ready?(query.data?.clinicalDepartmentIds??[]):[];
  return { clinicalDepartmentIds, ready, facilityId:ready?query.data?.facilityId??null:null, staffId: ready ? query.data?.staffId ?? null : null, loading: accountId !== null && query.isPending, failed: query.isError,
    permissions, can: (permission: string) => ready && permissions.includes(permission),
    canOpen: (path: string) => ready && canOpenStaffPath(path, permissions,clinicalDepartmentIds),
    reload: () => query.refetch() };
}
