import type { CatalogAuthorizationPort } from '../ports/catalog-authorization.port.js';
import type { CatalogKind } from '../ports/catalog-read.repository.js';
import type { CatalogMutation, CatalogWriteRepository } from '../ports/catalog-write.repository.js';
import type { S2CatalogPermission } from '../../domain/catalog/catalog-permisstion.js';
import { mutationId, parseCreate, parseUpdate, parseStatus, parseFacilityUpdate } from '../validation/catalog-mutation.js';
const permissions = {
  departments: { CREATE:'cfg.department.create', UPDATE:'cfg.department.update', SET_STATUS:'cfg.department.set-status' },
  specialties: { CREATE:'cfg.specialty.create', UPDATE:'cfg.specialty.update', SET_STATUS:'cfg.specialty.set-status' },
  rooms: { CREATE:'cfg.room.create', UPDATE:'cfg.room.update', SET_STATUS:'cfg.room.set-status' },
} as const;
export class WriteCatalogUseCase {
  constructor(private readonly authorization: CatalogAuthorizationPort, private readonly repository: CatalogWriteRepository) {}
  private async run(token: string, permission: S2CatalogPermission, build: () => CatalogMutation, correlationId: string) {
    const actor = await this.authorization.authorize(token, permission);
    // Chỉ dùng danh tính/phạm vi do IAM trả về. Không nhận actorId/facilityId từ body.
    const context = { accountId:mutationId(actor.accountId), staffId:mutationId(actor.staffId), facilityId:mutationId(actor.facilityId) };
    return this.repository.mutate(context, build(), correlationId);
  }
  create(token: string, kind: CatalogKind, body: unknown, correlationId: string) {
    return this.run(token, permissions[kind].CREATE, () => ({ operation:'CREATE', kind, fields:parseCreate(kind,body) }), correlationId);
  }
  update(token: string, kind: CatalogKind, id: unknown, body: unknown, correlationId: string) {
    return this.run(token, permissions[kind].UPDATE, () => ({ operation:'UPDATE', kind, id:mutationId(id), ...parseUpdate(kind,body) }), correlationId);
  }
  setStatus(token: string, kind: CatalogKind, id: unknown, body: unknown, correlationId: string) {
    return this.run(token, permissions[kind].SET_STATUS, () => ({ operation:'SET_STATUS', kind, id:mutationId(id), ...parseStatus(kind,body) }), correlationId);
  }
  updateFacility(token: string, body: unknown, correlationId: string) {
    return this.run(token,'cfg.facility.update',() => ({operation:'UPDATE_FACILITY',...parseFacilityUpdate(body)}),correlationId);
  }
}
