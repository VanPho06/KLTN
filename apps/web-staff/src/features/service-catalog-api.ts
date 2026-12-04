// [S2.8: NEW] Service Catalog API
import axios from 'axios';
import { authenticatedGateway } from '../lib/auth.api';
import {
  listDepartments,
  type Department,
} from './departments-api';
import {
  listSpecialties,
  type Specialty,
} from './specialties-api';

export const SERVICE_TYPES = [
  'EXAM',
  'LAB',
  'IMAGING',
  'PROCEDURE',
  'TELECONSULT',
  'OTHER',
] as const;

export type ServiceType = (typeof SERVICE_TYPES)[number];
export type ServiceStatus = 'ACTIVE' | 'INACTIVE';

export interface ServiceCatalog {
  id: string;
  facilityId: string;
  serviceCode: string;
  name: string;
  serviceType: ServiceType;
  departmentId: string | null;
  specialtyId: string | null;
  durationMinutes: number;
  requiresRoom: boolean;
  status: ServiceStatus;
  version: number;
}

export interface ServiceCatalogQuery {
  page?: number;
  limit?: number;
  q?: string;
  status?: ServiceStatus;
  serviceType?: ServiceType;
  departmentId?: string;
  specialtyId?: string;
  requiresRoom?: boolean;
}

export interface ServiceCatalogPage {
  data: ServiceCatalog[];
  pagination: {
    page: number;
    limit: number;
    hasMore: boolean;
  };
}

export interface CreateServiceInput {
  serviceCode?: string;
  name: string;
  serviceType: ServiceType;
  departmentId: string | null;
  specialtyId: string | null;
  durationMinutes: number;
  requiresRoom: boolean;
}

export interface UpdateServiceInput {
  expectedVersion: number;
  name?: string;
  durationMinutes?: number;
  requiresRoom?: boolean;
}

export interface SetServiceStatusInput {
  expectedVersion: number;
  status: ServiceStatus;
  reason: string;
}

export interface ServiceMutationResponse {
  data: ServiceCatalog;
  changed: boolean;
}

const BASE = '/access/catalog/services';

// [S2.8: NEW] GET danh sách
export async function listServiceCatalog(
  query: ServiceCatalogQuery = {},
): Promise<ServiceCatalogPage> {
  const response =
    await authenticatedGateway.get<ServiceCatalogPage>(
      BASE,
      { params: query },
    );

  return response.data;
}

// [S2.8: NEW] GET chi tiết
export async function getServiceCatalog(
  id: string,
): Promise<ServiceCatalog> {
  const response =
    await authenticatedGateway.get<{ data: ServiceCatalog }>(
      `${BASE}/${encodeURIComponent(id)}`,
    );

  return response.data.data;
}

// [S2.8: NEW] POST
export async function createServiceCatalog(
  input: CreateServiceInput,
): Promise<ServiceMutationResponse> {
  const response =
    await authenticatedGateway.post<ServiceMutationResponse>(
      BASE,
      input,
    );

  return response.data;
}

// [S2.8: NEW] PATCH
export async function updateServiceCatalog(
  id: string,
  input: UpdateServiceInput,
): Promise<ServiceMutationResponse> {
  const response =
    await authenticatedGateway.patch<ServiceMutationResponse>(
      `${BASE}/${encodeURIComponent(id)}`,
      input,
    );

  return response.data;
}

// [S2.8: NEW] PATCH status
export async function setServiceCatalogStatus(
  id: string,
  input: SetServiceStatusInput,
): Promise<ServiceMutationResponse> {
  const response =
    await authenticatedGateway.patch<ServiceMutationResponse>(
      `${BASE}/${encodeURIComponent(id)}/status`,
      input,
    );

  return response.data;
}

// [S2.8: NEW] Tải dữ liệu tham chiếu bằng API thật.
// Không sử dụng mock/data.ts.
async function collectAll<T>(
  loader: (
    page: number,
  ) => Promise<{
    data: T[];
    pagination: { hasMore: boolean };
  }>,
): Promise<T[]> {
  const results: T[] = [];

  for (let page = 1; page <= 1000; page++) {
    const response = await loader(page);

    results.push(...response.data);

    if (!response.pagination.hasMore) {
      return results;
    }
  }

  throw new Error('Danh sách vượt giới hạn phân trang');
}

export function loadServiceDepartments(): Promise<Department[]> {
  return collectAll(page =>
    listDepartments({ page, limit: 50 }),
  );
}

export function loadServiceSpecialties(): Promise<Specialty[]> {
  return collectAll(page =>
    listSpecialties({ page, limit: 50 }),
  );
}

// [S2.8: NEW] Xử lý mã lỗi từ BE
export function serviceCatalogError(error: unknown): string {
  if (!axios.isAxiosError(error)) {
    return error instanceof Error
      ? error.message
      : 'Không thể xử lý yêu cầu.';
  }

  if (!error.response) {
    return 'Không thể kết nối API Gateway hoặc Access Service.';
  }

  const body: unknown = error.response.data;
  let code: string | undefined;
  let message: string | undefined;

  if (
    body &&
    typeof body === 'object' &&
    'error' in body
  ) {
    const detail = body.error;

    if (detail && typeof detail === 'object') {
      if ('code' in detail && typeof detail.code === 'string') {
        code = detail.code;
      }

      if (
        'message' in detail &&
        typeof detail.message === 'string'
      ) {
        message = detail.message;
      }
    }
  }

  switch (code) {
    case 'FORBIDDEN':
      return 'Bạn không có quyền thực hiện chức năng này.';

    case 'VERSION_CONFLICT':
      return 'Dữ liệu đã thay đổi. Hãy tải lại trước khi lưu.';

    case 'CATALOG_CODE_CONFLICT':
      return 'Mã dịch vụ đã tồn tại trong cơ sở.';

    case 'INVALID_REFERENCE':
      return message ??
        'Khoa hoặc chuyên khoa được chọn không hợp lệ.';

    case 'CATALOG_IN_USE':
      return message ??
        'Dịch vụ còn được sử dụng trong lịch hẹn hoặc lượt khám.';

    case 'CATALOG_NOT_FOUND':
      return 'Không tìm thấy dịch vụ.';

    case 'INVALID_INPUT':
    case 'INVALID_QUERY':
      return message ?? 'Dữ liệu không hợp lệ.';

    case 'IAM_UNAVAILABLE':
      return 'Dịch vụ IAM tạm thời không khả dụng.';
  }

  if (error.response.status >= 500) {
    return 'Máy chủ tạm thời không khả dụng.';
  }

  return message ?? 'Không thể thực hiện yêu cầu.';
}