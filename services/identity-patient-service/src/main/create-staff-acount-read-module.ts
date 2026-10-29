import { StaffAccountReadAccess, StaffAccountReadAccessDependencies } from "../application/services/staff-account-read-access.js";
import { GetStaffAccountUseCase } from "../application/usecases/get-staff-account.use-case.js";
import { ListStaffAccountUseCase } from "../application/usecases/list-staff-accounts.use-case.js";
import { MongoStaffAccountReadRepository } from "../infrastructure/database/mongoose/repositories/mongo-staff-account-read.repository.js";



export function createStaffAccountReadModule(dependencies: StaffAccountReadAccessDependencies)
{
    const repository = new MongoStaffAccountReadRepository();
    const access = new StaffAccountReadAccess(dependencies);
    return {
        listStaffAccountUseCase : new ListStaffAccountUseCase(repository, access),
        getStaffAccountUseCase: new GetStaffAccountUseCase(repository, access)
    }
}