import type {
  RoleCatalogItem,
  RoleCatalogRepository,
} from '../ports/role-catalog.repository.js';

// Query nội bộ: caller phải kiểm tra iam.role.read cho toàn cơ sở trước.
// Endpoint hiện tại thực hiện kiểm tra đó trong middleware phân quyền.
export class ListRoleCatalogUseCase {
  constructor(private readonly roles: RoleCatalogRepository) {}

  async execute(facilityId: string): Promise<RoleCatalogItem[]> {
    if (typeof facilityId !== 'string' || !facilityId.trim()) {
      throw new Error('Thiếu phạm vi cơ sở khi đọc danh mục vai trò');
    }
    return this.roles.listForFacility(facilityId);
  }
}
