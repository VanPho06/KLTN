// [S2-SPECIALTY: ADDED]
// Tất cả API gọi qua API Gateway, sử dụng access token STAFF.

import { authenticatedGateway } from '../lib/auth.api';
import {
  listDepartments,
  type Department,
} from './departments-api';

export type SpecialtyStatus = 'ACTIVE' | 'INACTIVE';

export interface Specialty {
  id: string;
  facilityId: string;
  departmentId: string;
  specialtyCode: string;
  name: string;
  description: string | null;
  status: SpecialtyStatus;
  version: number;
}

export interface SpecialtyQuery {
  page?: number;
  limit?: number;
  q?: string;
  status?: SpecialtyStatus;
  departmentId?: string;
}

export interface SpecialtyPage {
  data: Specialty[];
  pagination: {
    page: number;
    limit: number;
    hasMore: boolean;
  };
}

export interface CreateSpecialtyInput {
  specialtyCode?: string;
  name: string;
  departmentId: string;
  description?: string | null;
}

export interface UpdateSpecialtyInput {
  expectedVersion: number;
  name?: string;
  description?: string | null;
}

export interface SetSpecialtyStatusInput {
  expectedVersion: number;
  status: SpecialtyStatus;
  reason: string;
}

export interface SpecialtyMutationResponse {
  data: Specialty;
  changed: boolean;
}

const BASE_PATH = '/access/catalog/specialties';

// [S2-SPECIALTY: API LIST]
export async function listSpecialties(
  query: SpecialtyQuery = {}
): Promise<SpecialtyPage> {
  const params = { ...query };

  if (params.q !== undefined) {
    params.q = params.q.trim();
    if (!params.q) delete params.q;
  }

  if (!params.departmentId) delete params.departmentId;

  const response =
    await authenticatedGateway.get<SpecialtyPage>(
      BASE_PATH,
      { params }
    );

  return response.data;
}

// [S2-SPECIALTY: API DETAIL]
export async function getSpecialty(
  specialtyId: string
): Promise<Specialty> {
  const response = await authenticatedGateway.get<{
    data: Specialty;
  }>(`${BASE_PATH}/${encodeURIComponent(specialtyId)}`);

  return response.data.data;
}

// [S2-SPECIALTY: API CREATE]
export async function createSpecialty(
  input: CreateSpecialtyInput
): Promise<SpecialtyMutationResponse> {
  const response =
    await authenticatedGateway.post<SpecialtyMutationResponse>(
      BASE_PATH,
      input
    );

  return response.data;
}

// [S2-SPECIALTY: API UPDATE]
export async function updateSpecialty(
  specialtyId: string,
  input: UpdateSpecialtyInput
): Promise<SpecialtyMutationResponse> {
  const response =
    await authenticatedGateway.patch<SpecialtyMutationResponse>(
      `${BASE_PATH}/${encodeURIComponent(specialtyId)}`,
      input
    );

  return response.data;
}

// [S2-SPECIALTY: API SET STATUS]
export async function setSpecialtyStatus(
  specialtyId: string,
  input: SetSpecialtyStatusInput
): Promise<SpecialtyMutationResponse> {
  const response =
    await authenticatedGateway.patch<SpecialtyMutationResponse>(
      `${BASE_PATH}/${encodeURIComponent(specialtyId)}/status`,
      input
    );

  return response.data;
}

// [S2-SPECIALTY: DEPARTMENT OPTIONS]
// Lấy các trang khoa để không bỏ sót khoa sau trang đầu.
// Phục vụ dropdown chọn khoa và hiển thị tên khoa.
export async function loadAllDepartmentsForSpecialties():
  Promise<Department[]> {
  const departments: Department[] = [];

  for (let page = 1; page <= 1000; page++) {
    const result = await listDepartments({
      page,
      limit: 50,
    });

    departments.push(...result.data);

    if (!result.pagination.hasMore) {
      return departments;
    }
  }

  throw new Error(
    'Danh sách khoa vượt giới hạn phân trang cho phép.'
  );
}