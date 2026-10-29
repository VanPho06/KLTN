import type { mongo } from 'mongoose';

type IndexDescription = {
  key: Record<string, unknown>;
  unique?: boolean;
  partialFilterExpression?: Record<string, unknown>;
  sparse?: boolean;
  collation?: { locale?: string };
};

const sameObject = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Cho phép phone unique toàn bộ hoặc partial chỉ theo kiểu string. */
export function hasUniqueIdentifierIndex(
  indexes: readonly IndexDescription[],
  field: 'phone' | 'email',
): boolean {
  return indexes.some(index =>
    sameObject(index.key, { [field]: 1 }) && index.unique === true &&
    index.sparse !== true && (!index.collation || index.collation.locale === 'simple') &&
    (sameObject(index.partialFilterExpression, { [field]: { $type: 'string' } }) ||
      (field === 'phone' && index.partialFilterExpression === undefined)),
  );
}

export function hasUniqueStaffCodeIndex(indexes: readonly IndexDescription[]): boolean {
  return indexes.some(index =>
    sameObject(index.key, { facilityId: 1, staffCode: 1 }) && index.unique === true &&
    !index.partialFilterExpression && index.sparse !== true &&
    (!index.collation || index.collation.locale === 'simple'),
  );
}

/** Chỉ đọc cấu hình. Không create/drop index trong request tạo tài khoản. */
export async function assertStaffAccountIndexes(db: mongo.Db): Promise<void> {
  const accountIndexes = await db.collection('user_accounts').listIndexes().toArray();
  const staffIndexes = await db.collection('staff').listIndexes().toArray();
  if (!hasUniqueIdentifierIndex(accountIndexes, 'phone')) {
    throw new Error('Thiếu unique index phù hợp cho user_accounts.phone');
  }
  if (!hasUniqueIdentifierIndex(accountIndexes, 'email')) {
    throw new Error('Thiếu unique partial index string cho user_accounts.email');
  }
  if (!hasUniqueStaffCodeIndex(staffIndexes)) {
    throw new Error('Thiếu unique index cho staff.facilityId + staff.staffCode');
  }
}
