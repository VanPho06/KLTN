import type { Actor, Permission, ServiceRef, VisitRef } from '../dto/contracts.js';
export interface AuthorizationPort {
    authorize(token: string, permission: Permission): Promise<Actor>;
}
export interface AccessDirectoryPort {
    service(token: string, id: string): Promise<ServiceRef>;
    visit(token: string, id: string): Promise<VisitRef>;
}
