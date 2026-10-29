// Quy tắc giá trị của nghiệp vụ; không phụ thuộc Express hoặc Mongoose.
export const CATALOG_STATUSES = ['ACTIVE', 'INACTIVE'] as const;
export const ROOM_STATUSES = ['ACTIVE', 'MAINTENANCE', 'INACTIVE'] as const;
export const ROOM_TYPES = [
  'CONSULTATION', 'LAB', 'IMAGING', 'PROCEDURE',
  'TELECONSULT', 'PHARMACY', 'CASHIER',
] as const;
export type CatalogStatus = typeof CATALOG_STATUSES[number];
export type RoomStatus = typeof ROOM_STATUSES[number];
export type RoomType = typeof ROOM_TYPES[number];
