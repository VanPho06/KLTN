import type { CatalogAuthorizationPort } from '../ports/catalog-authorization.port.js';
import type { CatalogReadRepository } from '../ports/catalog-read.repository.js';
import type { ServiceCatalogRepository, ServiceCatalogCommand } from '../ports/service-catalog.repository.js';
import type { S2CatalogPermission } from '../../domain/catalog/catalog-permisstion.js';
import { CatalogError } from '../errors/catalog.error.js';
import { mutationId } from '../validation/catalog-mutation.js';
import { parseCreateService, parseServicePatch, parseServiceQuery, parseServiceStatus } from '../validation/service-catalog-input.js';
export class ServiceCatalogUseCases {
  constructor(private readonly authorization:CatalogAuthorizationPort,
    private readonly facilities:Pick<CatalogReadRepository,'findFacility'>,
    private readonly repository:ServiceCatalogRepository) {}
  private async actor(token:string,permission:S2CatalogPermission) {
    const actor = await this.authorization.authorize(token,permission);
    return {accountId:mutationId(actor.accountId),staffId:mutationId(actor.staffId),facilityId:mutationId(actor.facilityId)};
  }
  private async readScope(token:string) {
    const actor = await this.actor(token,'cfg.service.read');
    const facility = await this.facilities.findFacility(actor.facilityId);
    if (!facility || facility.status !== 'ACTIVE') throw new CatalogError('FACILITY_NOT_AVAILABLE','Cơ sở chưa tồn tại hoặc không hoạt động');
    return actor.facilityId;
  }
  async list(token:string,query:unknown) {
    const facilityId = await this.readScope(token);
    return this.repository.list(facilityId,parseServiceQuery(query));
  }
  async detail(token:string,id:unknown,query:unknown) {
    const facilityId = await this.readScope(token);
    if (!query || typeof query !== 'object' || Object.keys(query).length) throw new CatalogError('INVALID_QUERY','Chi tiết không nhận query');
    const item = await this.repository.findById(facilityId,mutationId(id));
    if (!item) throw new CatalogError('CATALOG_NOT_FOUND','Không tìm thấy dịch vụ trong cơ sở');
    return item;
  }
  private async write(token:string,permission:S2CatalogPermission,build:()=>ServiceCatalogCommand,correlationId:string) {
    const actor = await this.actor(token,permission);
    return this.repository.mutate(actor,build(),correlationId);
  }
  create(token:string,body:unknown,correlationId:string) {
    return this.write(token,'cfg.service.create',()=>({operation:'CREATE',fields:parseCreateService(body)}),correlationId);
  }
  update(token:string,id:unknown,body:unknown,correlationId:string) {
    return this.write(token,'cfg.service.update',()=>({operation:'UPDATE',id:mutationId(id),...parseServicePatch(body)}),correlationId);
  }
  setStatus(token:string,id:unknown,body:unknown,correlationId:string) {
    return this.write(token,'cfg.service.set-status',()=>({operation:'SET_STATUS',id:mutationId(id),...parseServiceStatus(body)}),correlationId);
  }
}
