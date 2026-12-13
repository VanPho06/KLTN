import { PermissionCode } from "../../domain/authorization/permission-registry.js";
import { PermissionDeniedError } from "../errors/permission-denied.error.js";
import { AuthenticateAccessTokenUseCase } from "./authenticate-access-token.use-case.js";
import { RequireStaffPermissionUseCase } from "./require-staff-permission.use-case.js";
import { ResolveStaffFacilityScopeUseCase } from "./resolve-staff-facility-scope.use-case.js";

export interface S2CatalogAuthorizationDependencies {
    authenticateAccessTokenUseCase: Pick<AuthenticateAccessTokenUseCase, 'execute'>;
    resolveStaffFacilityScopeUseCase: Pick<ResolveStaffFacilityScopeUseCase, 'execute'>
    requireStaffPermissionUseCase: Pick<RequireStaffPermissionUseCase, 'execute'>
}

export class AuthorizeS2CatalogUseCase {
    constructor(private readonly dependencies: S2CatalogAuthorizationDependencies) { }
    async execute(rawtoken: string, permission: PermissionCode, departmentId?: string) {
        const account = await this.dependencies.authenticateAccessTokenUseCase.execute(rawtoken);
        if (account.accountType !== 'STAFF' || !account.staffId) throw new PermissionDeniedError();
        const scope = await this.dependencies.resolveStaffFacilityScopeUseCase.execute(account.accountId);
        const scoped = permission === 'vis.department.overview';
        if (scoped !== (departmentId !== undefined) || (scoped && (scope.jobType !== 'DOCTOR' || !/^[a-f0-9]{24}$/.test(departmentId ?? '')))) throw new PermissionDeniedError();
        if (permission === 'apt.journey.apply' && !['DOCTOR','RECEPTIONIST'].includes(scope.jobType ?? '')) throw new PermissionDeniedError();
        if (permission === 'vis.nursing.overview' && scope.jobType !== 'NURSE') throw new PermissionDeniedError();
        if (permission === 'vis.reception.overview' && !['RECEPTIONIST','MANAGER'].includes(scope.jobType ?? '')) throw new PermissionDeniedError();
        if (permission === 'vis.visit.close' && !['RECEPTIONIST','MANAGER'].includes(scope.jobType ?? '')) throw new PermissionDeniedError();
        if (permission === 'vis.visit.cancel' && scope.jobType !== 'RECEPTIONIST') throw new PermissionDeniedError();
        const target = departmentId === undefined ? scope : {type:'DEPARTMENT' as const, facilityId:scope.facilityId,departmentId};
        await this.dependencies.requireStaffPermissionUseCase.execute({ accountId: account.accountId, permission, scope:target })
        return {
            contractVersion: 1 as const, allowed: true as const,
            accountId: account.accountId, staffId: account.staffId,
            facilityId: scope.facilityId, permission, ...(departmentId === undefined ? {} : {departmentId}), ...(scope.jobType ? { jobType: scope.jobType } : {})
        };
    }
}