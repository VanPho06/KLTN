import { Types } from 'mongoose';
import type {
  RoleCatalogItem,
  RoleCatalogRepository,
} from '../../../../application/ports/role-catalog.repository.js';
import { RoleModel } from '../models/roles.model.js';

export class MongoRoleCatalogRepository implements RoleCatalogRepository {
  async listForFacility(facilityId: string): Promise<RoleCatalogItem[]> {
    if (!/^[a-f0-9]{24}$/i.test(facilityId)) {
      throw new Error('Phạm vi cơ sở nội bộ không hợp lệ');
    }

    const records = await RoleModel.find({
      $or: [
        { facilityId: new Types.ObjectId(facilityId) },
        // Chỉ null thật sự, không coi field bị thiếu là role dùng chung.
        { facilityId: { $type: 10 } },
      ],
      status: { $in: ['ACTIVE', 'INACTIVE'] },
    })
      .select({
        _id: 1, facilityId: 1, roleCode: 1, name: 1, description: 1,
        permissionsCode: 1, systemRole: 1, status: 1,
      })
      .sort({ roleCode: 1, _id: 1 })
      .lean()
      .exec();

    return records.map((record) => ({
      roleId: record._id.toHexString(),
      facilityId: record.facilityId?.toHexString() ?? null,
      roleCode: record.roleCode,
      name: record.name,
      description: record.description ?? null,
      permissionCodes: [...record.permissionsCode],
      systemRole: record.systemRole,
      status: record.status,
    }));
  }
}
