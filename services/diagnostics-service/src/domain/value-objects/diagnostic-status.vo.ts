export type DiagnosticType = 'LAB' | 'IMAGING';
export type TaskStatus = 'REQUESTED' | 'ACCEPTED' | 'IN_PROGRESS' | 'RESULT_READY' | 'RELEASED' | 'CANCELLED';
export type ResultStatus = 'DRAFT' | 'FINALIZED' | 'RELEASED' | 'AMENDED';
export type PaymentStatus = 'PENDING' | 'NOT_REQUIRED' | 'VERIFIED';
export type DiagnosticPriority = 'ROUTINE' | 'URGENT';
export type DiagnosticCatalogStatus = 'ACTIVE' | 'INACTIVE';
export type DiagnosticStaffRole = 'DOCTOR' | 'TECHNICIAN';
