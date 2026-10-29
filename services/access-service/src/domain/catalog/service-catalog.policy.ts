export const SERVICE_TYPES = ['EXAM','LAB','IMAGING','PROCEDURE','TELECONSULT','OTHER'] as const;
export type ServiceType = typeof SERVICE_TYPES[number];
// Chính sách S2.4: các dịch vụ đặt bác sĩ cần gắn một chuyên khoa.
// Khám tổng quát một chuyên khoa có thể dùng chuyên khoa Tổng quát.
export function serviceNeedsSpecialty(type: ServiceType): boolean {
  return type === 'EXAM' || type === 'TELECONSULT';
}
export function isServiceRoomPolicyValid(type: ServiceType, requiresRoom: boolean): boolean {
  return type !== 'TELECONSULT' || requiresRoom === false;
}
