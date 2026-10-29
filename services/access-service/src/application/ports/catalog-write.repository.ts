import type { CatalogKind, CatalogItem, FacilityView } from './catalog-read.repository.js';
import type { CatalogActor } from './catalog-authorization.port.js';
import type { RoomStatus, RoomType } from '../../domain/catalog/catalog.constants.js';
export interface CatalogCreateFields {
  code: string; name: string; description: string | null;
  departmentId: string | null; roomType?: RoomType;
}
export interface CatalogPatch { name?: string; description?: string | null; }
export interface FacilityPatch { name?: string; address?: FacilityView['address']; phone?: string | null; }
export type CatalogMutation =
  | { operation: 'CREATE'; kind: CatalogKind; fields: CatalogCreateFields }
  | { operation: 'UPDATE'; kind: CatalogKind; id: string; expectedVersion: number; fields: CatalogPatch }
  | { operation: 'SET_STATUS'; kind: CatalogKind; id: string; expectedVersion: number; status: RoomStatus; reason: string }
  | { operation: 'UPDATE_FACILITY'; expectedVersion: number; fields: FacilityPatch };
export interface CatalogWriteResult { item: CatalogItem | FacilityView; changed: boolean; }
export interface CatalogWriteRepository {
  mutate(actor: CatalogActor, command: CatalogMutation, correlationId: string): Promise<CatalogWriteResult>;
}
