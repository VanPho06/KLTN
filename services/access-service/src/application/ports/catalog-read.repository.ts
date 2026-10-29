
import type { CatalogStatus, RoomStatus, RoomType } from '../../domain/catalog/catalog.constants.js';
export type CatalogKind = 'departments' | 'specialties' | 'rooms';
export interface FacilityView {
  id: string; facilityCode: string; name: string;
  address: { line: string; ward: string; district: string; province: string; countryCode: string };
  timezone: string; phone: string | null; status: CatalogStatus; version: number;
}
interface CatalogViewBase { id: string; facilityId: string; name: string; version: number; }
export interface DepartmentView extends CatalogViewBase { departmentCode: string; description: string | null; status: CatalogStatus; }
export interface SpecialtyView extends CatalogViewBase { specialtyCode: string; departmentId: string; description: string | null; status: CatalogStatus; }
export interface RoomView extends CatalogViewBase { roomCode: string; departmentId: string | null; roomType: RoomType; status: RoomStatus; }
export type CatalogItem = DepartmentView | SpecialtyView | RoomView;
export interface CatalogQuery {
  page: number; limit: number; q?: string; status?: RoomStatus;
  departmentId?: string; roomType?: RoomType;
}
export interface CatalogPage { items: CatalogItem[]; page: number; limit: number; hasMore: boolean; }
export interface CatalogReadRepository {
  findFacility(facilityId: string): Promise<FacilityView | null>;
  list(kind: CatalogKind, facilityId: string, query: CatalogQuery): Promise<CatalogPage>;
  findById(kind: CatalogKind, facilityId: string, id: string): Promise<CatalogItem | null>;
}
