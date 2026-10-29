// [S2-FACILITY: ADDED]
// API quản lý thông tin cơ sở y tế qua API Gateway.

import { authenticatedGateway } from '../lib/auth.api';

// 1. Kiểu dữ liệu địa chỉ cơ sở
export interface FacilityAddress {
  line: string;
  ward: string;
  district: string;
  province: string;
  countryCode: string;
}

// 2. Dữ liệu cơ sở trả về từ Backend
export interface FacilityDetail {
  id: string;
  facilityCode: string;
  name: string;
  address: FacilityAddress;
  timezone: string;
  phone: string | null;
  status: 'ACTIVE' | 'INACTIVE';
  version: number;
}

// 3. Dữ liệu cập nhật cơ sở
export interface UpdateFacilityInput {
  expectedVersion: number;
  name?: string;
  address?: FacilityAddress;
  phone?: string | null;
}

// 4. API lấy thông tin cơ sở
export async function getFacility(): Promise<FacilityDetail> {
  const response = await authenticatedGateway.get<{
    data: FacilityDetail;
  }>('/access/catalog/facility');

  return response.data.data;
}

// 5. API cập nhật thông tin cơ sở
export async function updateFacility(
  input: UpdateFacilityInput
): Promise<{ data: FacilityDetail; changed: boolean }> {
  const response = await authenticatedGateway.patch<{
    data: FacilityDetail;
    changed: boolean;
  }>('/access/catalog/facility', input);

  return response.data;
}