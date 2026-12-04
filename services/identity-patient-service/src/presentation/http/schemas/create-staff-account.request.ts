import { z } from 'zod';
import { STAFF_JOB_TYPES } from '../../../domain/authorization/staff-job-type.js';

// HTTP kiểm tra cấu trúc; use case giữ quy tắc và chuẩn hóa nghiệp vụ.
export const createStaffAccountRequestSchema = z.strictObject({
  staffCode: z.string({ error: 'Mã nhân viên phải là chuỗi' }).optional(),
  departmentId: z.string().nullable().optional(),
  specialtyIds: z.array(z.string()).max(20).optional(),
  licenseNo: z.string().nullable().optional(),
  fullName: z.string({ error: 'Họ tên phải là chuỗi' }),
  jobType: z.enum(STAFF_JOB_TYPES, { error: 'Loại công việc không hợp lệ' }),
  phone: z.string({ error: 'Số điện thoại phải là chuỗi' }),
  email: z.string({ error: 'Email phải là chuỗi' }).optional(),
  password: z.string({ error: 'Mật khẩu phải là chuỗi' }),
});
