import { Buffer } from 'node:buffer';
import { parseStaffAssignment } from './staff-assignment.js';
import { STAFF_JOB_TYPES, type StaffJobType } from '../../domain/authorization/staff-job-type.js';
import type { CreateStaffAccountInput } from '../ports/create-staff-account.input.js';
import { InvalidStaffAccountInputError } from '../errors/invalid-staff-account-input.error.js';
import type { StaffAccountIdentifierNormalizer } from '../ports/staff-account-identifier-normalizer.js';

export type ValidatedStaffAccountInput = Omit<CreateStaffAccountInput, 'email' | 'staffCode'> & {
  staffCode: string;
  email: string | null;
};

const fields = new Set(['staffCode', 'fullName', 'jobType', 'phone', 'email', 'password', 'departmentId', 'specialtyIds', 'licenseNo']);
const isJobType = (value: unknown): value is StaffJobType =>
  STAFF_JOB_TYPES.some((jobType) => jobType === value);

export function validateCreateStaffAccountInput(
  input: CreateStaffAccountInput,
  identifiers: StaffAccountIdentifierNormalizer,
): ValidatedStaffAccountInput {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new InvalidStaffAccountInputError('body', 'Dữ liệu tạo nhân viên không hợp lệ');
  }
  if (Object.keys(input).some((key) => !fields.has(key))) {
    throw new InvalidStaffAccountInputError('body', 'Dữ liệu chứa trường không được phép');
  }

  if (input.staffCode !== undefined && typeof input.staffCode !== 'string') {
    throw new InvalidStaffAccountInputError('staffCode', 'Mã nhân viên phải là chuỗi');
  }
  const staffCode = input.staffCode === undefined ? '' : input.staffCode.trim().toUpperCase();
  if (input.staffCode !== undefined && !/^[A-Z0-9][A-Z0-9_-]{0,29}$/.test(staffCode)) {
    throw new InvalidStaffAccountInputError('staffCode', 'Mã nhân viên gồm 1–30 ký tự: chữ không dấu, số, gạch ngang hoặc gạch dưới; bắt đầu bằng chữ hoặc số');
  }

  if (/^STF-[0-9]{6}$/.test(staffCode)) throw new InvalidStaffAccountInputError('staffCode','Dải STF-xxxxxx do hệ thống cấp');
  if (typeof input.fullName !== 'string' || /[\u0000-\u001f\u007f]/u.test(input.fullName)) {
    throw new InvalidStaffAccountInputError('fullName', 'Họ tên phải là chuỗi và không chứa ký tự điều khiển');
  }
  const fullName = input.fullName.normalize('NFC').trim().replace(/\s+/gu, ' ');
  if (fullName.length < 1 || fullName.length > 200) {
    throw new InvalidStaffAccountInputError('fullName', 'Họ tên phải có từ 1 đến 200 ký tự');
  }
  if (!isJobType(input.jobType)) {
    throw new InvalidStaffAccountInputError('jobType', 'Loại công việc không hợp lệ');
  }

  if (typeof input.phone !== 'string' || input.phone.trim().length < 1 || input.phone.length > 32) {
    throw new InvalidStaffAccountInputError('phone', 'Số điện thoại không hợp lệ');
  }
  const phone = identifiers.normalizePhone(input.phone);
  if (phone === null) {
    throw new InvalidStaffAccountInputError('phone', 'Số điện thoại không hợp lệ');
  }
  if (typeof phone !== 'string' || !phone || phone.length > 32) {
    throw new Error('Phone normalizer không tuân thủ hợp đồng');
  }

  let email: string | null = null;
  if (input.email !== undefined) {
    if (typeof input.email !== 'string' || input.email.length > 254) {
      throw new InvalidStaffAccountInputError('email', 'Email không hợp lệ');
    }
    if (input.email.trim() !== '') {
      email = identifiers.normalizeEmail(input.email);
      if (email === null) {
        throw new InvalidStaffAccountInputError('email', 'Email không hợp lệ');
      }
      if (typeof email !== 'string' || !email || email.length > 254) {
        throw new Error('Email normalizer không tuân thủ hợp đồng');
      }
    }
  }

  if (typeof input.password !== 'string') {
    throw new InvalidStaffAccountInputError('password', 'Mật khẩu phải là chuỗi');
  }
  if (Buffer.byteLength(input.password, 'utf8') > 72) {
    throw new InvalidStaffAccountInputError('password', 'Mật khẩu vượt giới hạn 72 byte UTF-8 của bcrypt');
  }
  if ([...input.password].length < 12 || input.password.trim() === '' || input.password.includes('\u0000')) {
    throw new InvalidStaffAccountInputError('password', 'Mật khẩu phải có ít nhất 12 ký tự, không chỉ gồm khoảng trắng và không chứa ký tự NUL');
  }

  // Liệt kê rõ từng trường. Không trải ...input vào lệnh ghi database.
  // Không trim/normalize mật khẩu: giữ nguyên chuỗi người dùng đã nhập.
  const assignment = input.staffCode === undefined || ['departmentId','specialtyIds','licenseNo'].some(k=>Object.prototype.hasOwnProperty.call(input,k)) ? parseStaffAssignment(input.jobType,input) : {};
  return { staffCode, fullName, jobType: input.jobType, phone, email, password: input.password, ...assignment };
}
