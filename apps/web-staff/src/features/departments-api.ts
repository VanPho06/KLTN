import { authenticatedGateway } from '../lib/auth.api';

// =====================================================
// 1. TYPES
// =====================================================

// Trạng thái khoa
export type DepartmentStatus = 'ACTIVE' | 'INACTIVE';

// Thông tin một khoa
export interface Department {
  id: string;
  facilityId: string;
  departmentCode: string;
  name: string;
  description: string | null;
  status: DepartmentStatus;
  version: number;
}

// Bộ lọc danh sách khoa
export interface DepartmentQuery {
  page?: number;
  limit?: number;
  q?: string;
  status?: DepartmentStatus;
}

// Response danh sách khoa
export interface DepartmentPage {
  data: Department[];

  pagination: {
    page: number;
    limit: number;
    hasMore: boolean;
  };
}

// Input tạo khoa
export interface CreateDepartmentInput {
  departmentCode?: string;
  name: string;
  description?: string | null;
}

// Input cập nhật khoa
export interface UpdateDepartmentInput {
  expectedVersion: number;
  name?: string;
  description?: string | null;
}

// Input thay đổi trạng thái khoa
export interface SetDepartmentStatusInput {
  expectedVersion: number;
  status: DepartmentStatus;
  reason: string;
}

// Response khi ghi dữ liệu
export interface DepartmentMutationResponse {
  data: Department;
  changed: boolean;
}

// =====================================================
// 2. GET DEPARTMENTS
// =====================================================

// [S2-DEPARTMENT: API LIST]

export async function listDepartments(
  query: DepartmentQuery = {}
): Promise<DepartmentPage> {
  const params: DepartmentQuery = {
    ...query,
  };

  // Không gửi q rỗng vì Backend yêu cầu q có 1-80 ký tự.
  if (params.q !== undefined) {
    params.q = params.q.trim();

    if (!params.q) {
      delete params.q;
    }
  }

  const response =
    await authenticatedGateway.get<DepartmentPage>(
      '/access/catalog/departments',
      { params }
    );

  return response.data;
}

// =====================================================
// 3. GET DEPARTMENT DETAIL
// =====================================================

// [S2-DEPARTMENT: API DETAIL]

export async function getDepartment(
  departmentId: string
): Promise<Department> {
  const response = await authenticatedGateway.get<{
    data: Department;
  }>(
    `/access/catalog/departments/${encodeURIComponent(departmentId)}`
  );

  return response.data.data;
}

// =====================================================
// 4. CREATE DEPARTMENT
// =====================================================

// [S2-DEPARTMENT: API CREATE]

export async function createDepartment(
  input: CreateDepartmentInput
): Promise<DepartmentMutationResponse> {
  const response =
    await authenticatedGateway.post<DepartmentMutationResponse>(
      '/access/catalog/departments',
      input
    );

  return response.data;
}

// =====================================================
// 5. UPDATE DEPARTMENT
// =====================================================

// [S2-DEPARTMENT: API UPDATE]

export async function updateDepartment(
  departmentId: string,
  input: UpdateDepartmentInput
): Promise<DepartmentMutationResponse> {
  const response =
    await authenticatedGateway.patch<DepartmentMutationResponse>(
      `/access/catalog/departments/${encodeURIComponent(departmentId)}`,
      input
    );

  return response.data;
}

// =====================================================
// 6. SET DEPARTMENT STATUS
// =====================================================

// [S2-DEPARTMENT: API SET STATUS]

export async function setDepartmentStatus(
  departmentId: string,
  input: SetDepartmentStatusInput
): Promise<DepartmentMutationResponse> {
  const response =
    await authenticatedGateway.patch<DepartmentMutationResponse>(
      `/access/catalog/departments/${encodeURIComponent(departmentId)}/status`,
      input
    );

  return response.data;
}