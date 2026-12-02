import { S2CatalogPermission } from "../../domain/catalog/catalog-permisstion.js";


export interface CatalogActor{
    accountId: string;
    staffId: string;
    facilityId: string
    jobType?: string;
}
export interface CatalogAuthorizationPort{
    authorize(rawToken: string, permisstion: S2CatalogPermission): Promise<CatalogActor>;
}