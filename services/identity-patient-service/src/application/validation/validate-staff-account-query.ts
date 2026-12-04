import { STAFF_JOB_TYPES } from '../../domain/authorization/staff-job-type.js';
import type { ListStaffAccountsInput } from '../dtos/staff-account-read.dto.js';
import type { StaffAccountListQuery } from '../ports/staff-account-read.repository.js';
import { StaffAccountReadError } from '../errors/staff-account-read.error.js';

const fields = new Set(['page', 'pageSize', 'q', 'jobType', 'staffStatus', 'accountStatus', 'departmentId', 'specialtyId']);
function invalid(field: string, message: string): never {
  throw new StaffAccountReadError('INVALID_STAFF_QUERY', message, field);
}

export function validateStaffAccountQuery(input: ListStaffAccountsInput): StaffAccountListQuery {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some(key => !fields.has(key))) invalid('query', 'Query chứa trường không hợp lệ');
  const page = input.page === undefined ? 1 : input.page;
  const pageSize = input.pageSize === undefined ? 20 : input.pageSize;
  if (!Number.isSafeInteger(page) || page < 1 || page > 1000) invalid('page', 'page phải là số nguyên từ 1 đến 1000');
  if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 50) invalid('pageSize', 'pageSize phải là số nguyên từ 1 đến 50');
  if (input.q !== undefined && typeof input.q !== 'string') invalid('q', 'Từ khóa phải là chuỗi');
  const q = input.q?.trim();
  if (q && (q.length < 2 || q.length > 100)) invalid('q', 'Từ khóa cần từ 2 đến 100 ký tự');
  if (input.jobType !== undefined && !(STAFF_JOB_TYPES as readonly unknown[]).includes(input.jobType)) {
    invalid('jobType', 'Loại công việc không hợp lệ');
  }
  if (input.staffStatus !== undefined && !['ACTIVE', 'ON_LEAVE', 'INACTIVE'].includes(input.staffStatus)) {
    invalid('staffStatus', 'Trạng thái hồ sơ nhân viên không hợp lệ');
  }
  if (input.accountStatus !== undefined && !['PENDING', 'ACTIVE', 'LOCKED', 'DISABLED'].includes(input.accountStatus)) {
    invalid('accountStatus', 'Trạng thái tài khoản không hợp lệ');
  }
  for(const key of ['departmentId','specialtyId'] as const){const v=input[key];if(v!==undefined&&(typeof v!=='string'||! /^[a-f0-9]{24}$/i.test(v)))invalid(key,'ID không hợp lệ');}
  return {
    page, pageSize,
    ...(input.departmentId===undefined?{}:{departmentId:input.departmentId.toLowerCase()}),
    ...(input.specialtyId===undefined?{}:{specialtyId:input.specialtyId.toLowerCase()}),
    ...(q ? { q } : {}),
    ...(input.jobType === undefined ? {} : { jobType: input.jobType }),
    ...(input.staffStatus === undefined ? {} : { staffStatus: input.staffStatus }),
    ...(input.accountStatus === undefined ? {} : { accountStatus: input.accountStatus }),
  };
}
