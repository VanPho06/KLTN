import { z } from 'zod';
import { STAFF_JOB_TYPES } from '../../../domain/authorization/staff-job-type.js';

// HTTP query là chuỗi. Chỉ đổi số nguyên thập phân hợp lệ, không dùng parseInt('2abc').
const integerQuery = z.string().regex(/^[1-9]\d{0,9}$/, 'Tham số phải là số nguyên dương')
  .transform(value => Number(value));

export const listStaffAccountsQuerySchema = z.strictObject({
  page: integerQuery.optional(),
  pageSize: integerQuery.optional(),
  q: z.string().optional(),
  departmentId: z.string().regex(/^[a-f0-9]{24}$/i).optional(),
  specialtyId: z.string().regex(/^[a-f0-9]{24}$/i).optional(),
  jobType: z.enum(STAFF_JOB_TYPES).optional(),
  staffStatus: z.enum(['ACTIVE', 'ON_LEAVE', 'INACTIVE']).optional(),
  accountStatus: z.enum(['PENDING', 'ACTIVE', 'LOCKED', 'DISABLED']).optional(),
});

export const getStaffAccountParamsSchema = z.strictObject({
  staffId: z.string(),
});

// API chi tiết chưa nhận query; không chấp nhận facilityId/role do client tự gửi.
export const getStaffAccountQuerySchema = z.strictObject({});
