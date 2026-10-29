import { RequireStaffPermissionUseCase } from "../usecases/require-staff-permission.use-case.js";
import { ResolveStaffFacilityScopeUseCase } from "../usecases/resolve-staff-facility-scope.use-case.js";
import {StaffAccountReadActor} from "../dtos/staff-account-read.dto.js"
import { PermissionDeniedError } from "../errors/permission-denied.error.js";
export interface StaffAccountReadAccessDependencies{
    resolveStaffFacilityScopeUseCase: Pick<ResolveStaffFacilityScopeUseCase, 'execute'>;
    requireStaffPermissionUseCase: Pick<RequireStaffPermissionUseCase,'execute'>;
}

export class StaffAccountReadAccess {
    constructor(private readonly dependencies: StaffAccountReadAccessDependencies){}
    async requireFacility(actor: StaffAccountReadActor): Promise<string>
    {
        console.log(actor)
        if(!actor || typeof actor.accountId !== 'string' || !/^[a-f0-9]{24}$/i.test(actor.accountId))
        {
            throw new PermissionDeniedError();
        }
        const scope = await this.dependencies.resolveStaffFacilityScopeUseCase.execute(actor.accountId);
        if(!scope || scope.type !== 'FACILITY' || typeof scope.facilityId !== 'string' || !/^[a-f0-9]{24}$/i.test(scope.facilityId))
        {
            throw new PermissionDeniedError()
        }
        await this.dependencies.requireStaffPermissionUseCase.execute({accountId :actor.accountId,permission: 'iam.staff.read', scope})
        return scope.facilityId;
    }
}
