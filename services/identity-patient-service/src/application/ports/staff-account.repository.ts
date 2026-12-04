import { StaffJobType } from "../../domain/authorization/staff-job-type.js";


export interface CreatePendingStaffAccountInput {
  actorAccountId: string;
   correlationId?: string;
  actorStaffId: string;
  facilityId: string;
  staffCode: string;
  fullName: string;
  jobType: StaffJobType;
  phone: string;
  email: string | null;
  passwordHash: string;
  departmentId?: string | null;
  specialtyIds?: string[];
  licenseNo?: string | null;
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

export interface StaffAccountRepository {
  /**
   * Tạo mới account STAFF/PENDING, hồ sơ nhân viên và audit trong local
   * transaction S1; liên kết account.staffId và staff.userAccountId.
   * Không cập nhật tài khoản đã có khi trùng phone/email/staffCode.
   * Không tạo role assignment hoặc truy cập database S2.
   * Hoặc commit toàn bộ, hoặc không lưu bộ dữ liệu mới này.
   * Implementation phải kiểm tra lại actor/phạm vi theo chính sách ghi.
   */
  createPendingWithStaff(
    input: CreatePendingStaffAccountInput,
  ): Promise<CreatedStaffAccount>;
}
