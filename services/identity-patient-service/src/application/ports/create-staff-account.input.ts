import type { StaffJobType } from '../../domain/authorization/staff-job-type.js';

// Dữ liệu nghiệp vụ nhận từ form sau khi HTTP đã kiểm tra cấu trúc body.
// Use case vẫn phải chuẩn hóa và kiểm tra quy tắc nghiệp vụ.
export interface CreateStaffAccountInput {
  staffCode?: string;
  departmentId?: string | null;
  specialtyIds?: string[];
  licenseNo?: string | null;
  fullName: string;
  jobType: StaffJobType;
  phone: string;
  email?: string;
  password: string;
}

// Context được server dựng từ kết quả xác thực; không nhận từ req.body.
//Xác định tài khoản sử dụng để tạo staff account
export interface CreateStaffAccountActor {
  accountId: string;
  authorizationHeader?: string;
  /** ID do server tạo để truy vết request; không lấy từ body. */
   correlationId?: string;
}
