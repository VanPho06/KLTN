// Các quyền IAM đầu tiên. Bổ sung mã mới khi triển khai nghiệp vụ tương ứng.
export const PERMISSION_CODES = [
  'iam.staff.read',
  'iam.staff.create',
  'iam.role.read',
  'iam.role.manage',
  'iam.role.assign',
  'iam.role.revoke',
] as const;

export type PermissionCode = (typeof PERMISSION_CODES)[number];

const knownPermissions = new Set<string>(PERMISSION_CODES);

export function isPermissionCode(value: unknown): value is PermissionCode {
  return typeof value === 'string' && knownPermissions.has(value);
}
