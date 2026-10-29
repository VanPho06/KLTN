import { permission } from "process";
import { S2CatalogPermission } from "../../domain/catalog/catalog-permisstion.js";
import { CatalogError } from "../errors/catalog.error.js";
import { CatalogAuthorizationPort } from "../ports/catalog-authorization.port.js";
import { CatalogKind, CatalogReadRepository } from "../ports/catalog-read.repository.js";
import { parseCatalogId, parseCatalogQuery } from "../validation/catalog-query.js";

const permissions: Record<CatalogKind, S2CatalogPermission> = {
    departments: 'cfg.department.read', specialties: 'cfg.specialty.read', rooms: 'cfg.room.read',
};

export class ReadCatalogUseCase {
    constructor(
        private readonly authorization: CatalogAuthorizationPort,
        private readonly repository: CatalogReadRepository
    ) { }
    private async context(token: string, permisstion: S2CatalogPermission) {
        const actor = await this.authorization.authorize(token, permisstion)
        const facilityId = parseCatalogId(actor.facilityId)
        const facility = await this.repository.findFacility(facilityId);
        if (!facility || facility.status !== 'ACTIVE') throw new CatalogError('FACILITY_NOT_AVAILABLE', 'Cơ sở chưa tồn tại hoặc không hoạt động');
        return { facilityId, facility };
    }
    async facility(token: string, query: unknown) {
        const { facility } = await this.context(token, "cfg.facility.read");
        if (!query || typeof query !== 'object' || Object.keys(query).length) throw new CatalogError('INVALID_QUERY', 'Endpoint cơ sở không nhận query');
        return facility;
    }
    async list(token: string, kind: CatalogKind, query: unknown) {
        const { facilityId } = await this.context(token, permissions[kind]);
        return this.repository.list(kind, facilityId, parseCatalogQuery(kind, query));
    }
    async detail(token: string, kind: CatalogKind, rawId: unknown, query: unknown) {
        const { facilityId } = await this.context(token, permissions[kind]);
        if (!query || typeof query !== 'object' || Object.keys(query).length) throw new CatalogError('INVALID_QUERY', 'Endpoint chi tiết không nhận query');
        const item = await this.repository.findById(kind, facilityId, parseCatalogId(rawId));
        if (!item) throw new CatalogError('CATALOG_NOT_FOUND', 'Không tìm thấy dữ liệu');
        return item;
    }


}