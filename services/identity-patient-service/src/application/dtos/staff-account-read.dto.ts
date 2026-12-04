import type { StaffJobType } from '../../domain/authorization/staff-job-type.js';

export type StaffProfileStatus = 'ACTIVE' | 'ON_LEAVE' | 'INACTIVE';
export type StaffLoginStatus = 'PENDING' | 'ACTIVE' | 'LOCKED' | 'DISABLED';

export interface ListStaffAccountsInput {
  page?: number;
  pageSize?: number;
  q?: string;
  departmentId?: string;
  specialtyId?: string;
  jobType?: StaffJobType;
  staffStatus?: StaffProfileStatus;
  accountStatus?: StaffLoginStatus;
}

export interface StaffLoginSummary {
  accountId: string;
  accountType: 'STAFF';
  status: StaffLoginStatus;
  phone: string | null;
  email: string | null;
}

export interface StaffAccountListItem {
  staffId: string;
  staffCode: string;
  fullName: string;
  jobType: StaffJobType;
  staffStatus: StaffProfileStatus;
  facilityId: string;
  departmentId: string | null;
  account: StaffLoginSummary;
  // ISO UTC; null hỗ trợ các document cũ thiếu timestamp khi import.
  createdAt: string | null;
  updatedAt: string | null;
}

export interface StaffAccountDetail extends StaffAccountListItem {
  specialtyIds: string[];
  licenseNo: string | null;
  contact: { phone: string | null; email: string | null } | null;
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

// Actor lấy từ authenticatedAccount do middleware xác minh JWT tạo.
export interface StaffAccountReadActor { accountId: string; }
