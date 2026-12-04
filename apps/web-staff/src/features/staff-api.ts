import axios from "axios";
import { authenticatedGateway } from "../lib/auth.api";

/**
 * API integration seam — not used by the standalone prototype.
 * Endpoints below are proposals and MUST be aligned with your API Gateway routes.
 * Do not pass actorAccountId, actorStaffId, facilityId or passwordHash from frontend.
 */
export const STAFF_JOB_TYPES = [
  'DOCTOR',
  'NURSE',
  'RECEPTIONIST',
  'TECHNICIAN',
  'CASHIER',
  'PHARMACIST',
  'MANAGER',
  'ADMIN',
  'OTHER',
] as const;
export type StaffJobType = (typeof STAFF_JOB_TYPES)[number];
export type StaffStatus =
  | 'ACTIVE'
  | 'ON_LEAVE'
  | 'INACTIVE';
export type StaffAccountStatus =
  | 'PENDING'
  | 'ACTIVE'
  | 'LOCKED'
  | 'DISABLED';
export interface StaffLoginSummary {
  accountId: string;
  accountType: 'STAFF';
  status: StaffAccountStatus;
  phone: string | null;
  email: string | null;
}
export interface StaffAccountListItem {
  staffId: string;
  staffCode: string;
  fullName: string;
  jobType: StaffJobType;
  staffStatus: StaffStatus;

  facilityId: string;
  departmentId: string | null;

  account: StaffLoginSummary;

  createdAt: string | null;
  updatedAt: string | null;
}
export interface StaffAccountDetail
  extends StaffAccountListItem {

  specialtyIds: string[];
  licenseNo: string | null;

  contact: {
    phone: string | null;
    email: string | null;
  } | null;

  account: StaffLoginSummary & {
    verifiedAt: string | null;
    createdAt: string | null;
    updatedAt: string | null;
  };
}
export interface StaffAccountPage {
  data: StaffAccountListItem[];

  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
    hasNext: boolean;
    hasPrevious: boolean;
  };
}
export interface ListStaffAccountsParams {
  page?: number;
  pageSize?: number;
  q?: string;
  departmentId?: string;
  specialtyId?: string;
  jobType?: StaffJobType;
  staffStatus?: StaffStatus;
  accountStatus?: StaffAccountStatus;
}
export interface CreateStaffAccountInput {
  staffCode?: string;
  departmentId?: string | null;
  specialtyIds?: string[];
  licenseNo?: string | null;
  fullName: string;
  jobType: string;
  phone: string;
  email?: string;
  password: string;
}
export interface CreatedStaffAccount {
  accountId: string;
  staffId: string;
  facilityId: string;
  staffCode: string;
  accountType: 'STAFF';
  accountStatus: 'PENDING';
  staffStatus: 'ACTIVE';
}
const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:3000';

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
    this.name = 'ApiError';
  }
}
/** Access token supplied by AuthProvider (memory), never from localStorage. */
// export async function staffRequest<T>(path: string, opts: {
//   method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
//   accessToken?: string;
//   body?: unknown;
// } = {}): Promise<T> {
//   const response = await fetch(`${API_BASE_URL}${path}`, {
//     method: opts.method ?? 'GET',
//     credentials: 'include',
//     headers: {
//       ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
//       ...(opts.accessToken ? { Authorization: `Bearer ${opts.accessToken}` } : {}),
//     },
//     body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
//   });
//   // Production: validate response body at runtime (e.g. Zod) instead of trusting generic T.
//   const result: unknown = await response.json().catch(() => null);
//   if (!response.ok) {
//     const parsed = result && typeof result === 'object' ? result as Record<string, unknown> : {};
//     throw new ApiError(response.status, typeof parsed.code === 'string' ? parsed.code : 'HTTP_ERROR', typeof parsed.message === 'string' ? parsed.message : 'Yêu cầu không thành công');
//   }
//   return result as T;
// }

// Example proposed route only. Confirm route naming with the actual Gateway.
// export const createStaffAccountRequest = (accessToken: string, input: CreateStaffAccountInput) =>
//   staffRequest<CreatedStaffAccount>('/api/staff/accounts', {
//     method: 'POST', accessToken, body: input,
//   });

export async function listStaffAccounts(params: ListStaffAccountsParams = {}) : Promise<StaffAccountPage>
{
  const response = await authenticatedGateway.get<StaffAccountPage>('/auth/staff', {params});
  return response.data;
}
export async function  getStaffAccount(staffId: string): Promise<StaffAccountDetail> {
  const response = await authenticatedGateway.get<StaffAccountDetail>(`/auth/staff/${encodeURIComponent(staffId)}`)
  return response.data;
}

export async function createStaffAccount(input: CreateStaffAccountInput): Promise<CreatedStaffAccount>  {
  const response = await authenticatedGateway.post<{data:CreatedStaffAccount}>('/auth/staff', input);
  return response.data.data
}
export function getStaffApiErrorMessage(
  error: unknown
): string {

  if (axios.isAxiosError(error)) {
    const response = error.response;
    const body: unknown = response?.data;

    if (
      typeof body === 'object' &&
      body !== null &&
      'error' in body
    ) {
      const apiError = body.error;
      if (
        typeof apiError === 'object' &&
        apiError !== null &&
        'message' in apiError &&
        typeof apiError.message === 'string'
      ) {
        const detail='details' in apiError && Array.isArray(apiError.details)?apiError.details[0]:null;
        return detail && typeof detail.message==='string'?detail.message:apiError.message;
      }
    }
    if (response?.status === 401) {
      return 'Phiên đăng nhập không hợp lệ.';
    }
    if (response?.status === 403) {
      return 'Bạn không có quyền thực hiện thao tác.';
    }
    if (response?.status === 429) {
      return 'Bạn gửi quá nhiều yêu cầu. Vui lòng thử lại sau.';
    }
    if (!response) {
      return 'Không thể kết nối API Gateway.';
    }
    return 'Yêu cầu đến máy chủ thất bại.';
  }
  return 'Đã xảy ra lỗi không xác định.';
}
export interface StaffAssignmentInput {departmentId:string|null;specialtyIds:string[];licenseNo:string|null}
export interface StaffProfile extends StaffAssignmentInput {staffId:string;staffCode:string;fullName:string;jobType:StaffJobType;staffStatus:StaffStatus;version:number}
export async function getStaffProfile(staffId:string){return (await authenticatedGateway.get<{data:StaffProfile}>(`/auth/staff/${encodeURIComponent(staffId)}/profile`)).data.data;}
export async function updateStaffProfile(staffId:string,input:StaffAssignmentInput&{fullName:string;expectedVersion:number;reason:string}){return (await authenticatedGateway.patch<{data:StaffProfile}>(`/auth/staff/${encodeURIComponent(staffId)}/profile`,input)).data.data;}


