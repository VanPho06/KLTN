// Công việc của nhân viên. Quyền truy cập vẫn lấy từ role_assignments.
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
