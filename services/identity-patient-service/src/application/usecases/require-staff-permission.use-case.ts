import { isPermissionCode, PermissionCode } from "../../domain/authorization/permission-registry.js";
import { grantAllowsPermission, PermissionScope } from "../../domain/authorization/staff-permission-policy.js";
import { PermissionDeniedError } from "../errors/permission-denied.error.js";
import { StaffAuthorizationRepository } from "../ports/staff-authorization.repository.js";


export interface RequireStaffPermissionInput {
    accountId: string; //Lấy từ middleware đã xác minh từ JWT.
    permission: PermissionCode;
    scope: PermissionScope
}

export class RequireStaffPermissionUseCase {
    constructor(
        private readonly authorizion: StaffAuthorizationRepository,
        private readonly now: () => Date = () => new Date()
    ) { }

    async execute(input: RequireStaffPermissionInput): Promise<void> {

        //Kiểm tra account có quyền thực hiện hay không
        if (
            typeof input.accountId !== 'string' || !input.accountId.trim() ||
            !isPermissionCode(input.permission) ||
            !input.scope ||
            typeof input.scope.facilityId !== 'string' || !input.scope.facilityId.trim() ||
            (input.scope.type !== 'FACILITY' && input.scope.type !== 'DEPARTMENT') ||
            (input.scope.type === 'DEPARTMENT' &&
                (typeof input.scope.departmentId !== 'string' || !input.scope.departmentId.trim()))
        ) {
            throw new PermissionDeniedError();
        }
        const principal = await this.authorizion.findPrincipal(input.accountId);
        // console.log(principal)
        //Kiểm tra tài khoản có còn quyền thực hiện không
        if (
            !principal ||
            principal.accountId !== input.accountId ||
            principal.accountType !== 'STAFF' ||
            principal.accountStatus !== 'ACTIVE' ||
            principal.staffAccountId !== principal.accountId ||
            principal.staffStatus !== 'ACTIVE' ||
            principal.facilityId !== input.scope.facilityId
        ) {
            throw new PermissionDeniedError();
        }
        const grants = await this.authorizion.findCandidateGrants(input.accountId, input.scope.facilityId);

        const checkAt = this.now();
        
        const allowed = grants.some((grant) => grantAllowsPermission(grant, input.permission, input.scope, checkAt))
        
        if(!allowed) throw new PermissionDeniedError()

    }
}