export interface RoleCatalogItem {
  roleId: string;
  facilityId: string | null;
  roleCode: string;
  name: string;
  description: string | null;
  permissionCodes: string[];
  systemRole: boolean;
  status: string;
}

export interface RoleCatalogRepository {
  // Bao gồm role riêng của cơ sở và role dùng chung (facilityId null).
  listForFacility(facilityId: string): Promise<RoleCatalogItem[]>;
}
