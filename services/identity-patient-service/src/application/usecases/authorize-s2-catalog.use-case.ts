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
    async execute(rawtoken: string, permission: PermissionCode) {
        const account = await this.dependencies.authenticateAccessTokenUseCase.execute(rawtoken);
        if (account.accountType !== 'STAFF' || !account.staffId) throw new PermissionDeniedError();
        const scope = await this.dependencies.resolveStaffFacilityScopeUseCase.execute(account.accountId);
        await this.dependencies.requireStaffPermissionUseCase.execute({ accountId: account.accountId, permission, scope })
        return {
            contractVersion: 1 as const, allowed: true as const,
            accountId: account.accountId, staffId: account.staffId,
            facilityId: scope.facilityId, permission, ...(scope.jobType ? { jobType: scope.jobType } : {})
        };
    }
}