import type {
  CurrentAccountRecord,
  CurrentAccountRepository,
} from '../../../../application/ports/current-account.repository.js';
import { UserAccount as UserAccountModel } from '../models/user-account.model.js';

export class MongoCurrentAccountRepository implements CurrentAccountRepository {
  async findById(accountId: string): Promise<CurrentAccountRecord | null> {
    // ID trong hệ thống hiện tại là ObjectId. Chặn ID sai trước khi Mongoose cast.
    if (!/^[a-f0-9]{24}$/.test(accountId)) return null;

    const record = await UserAccountModel.findById(accountId)
      .select({
        _id: 1,
        accountType: 1,
        status: 1,
        tokenVersion: 1,
        mustChangePassword: 1,
        phone: 1,
        email: 1,
        patientId: 1,
        staffId: 1,
      })
      .lean()
      .exec();

    if (!record) return null;

    return {
      accountId: record._id.toString(),
      accountType: record.accountType,
      status: record.status,
      tokenVersion: record.tokenVersion,
      ...(record.mustChangePassword === true ? { mustChangePassword: true } : {}),
      phone: record.phone ?? null,
      email: record.email ?? null,
      patientId: record.patientId?.toString() ?? null,
      staffId: record.staffId?.toString() ?? null,
    };
  }
}
