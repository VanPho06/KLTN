import { validate } from "zod";
import { ListStaffAccountsInput, StaffAccountPage, StaffAccountReadActor } from "../dtos/staff-account-read.dto.js";
import { StaffAccountReadRepository } from "../ports/staff-account-read.repository.js";
import { StaffAccountReadAccess } from "../services/staff-account-read-access.js";
import { validateStaffAccountQuery } from "../validation/validate-staff-account-query.js";


export class ListStaffAccountUseCase {
    constructor(
        private readonly accounts: StaffAccountReadRepository,
        private readonly access: Pick<StaffAccountReadAccess,'requireFacility'>
    ){}
    async execute(actor: StaffAccountReadActor, input: ListStaffAccountsInput): Promise<StaffAccountPage>{
        const facilityId = await this.access.requireFacility(actor);
        const query = validateStaffAccountQuery(input);
        const result = await this.accounts.listForFacility(facilityId,query);
        if(!Number.isInteger(result.total) || result.total < 0) throw new Error("Repository trả tổng số nhân viên không hợp lệ");
        const totalPages = Math.ceil(result.total / query.pageSize)
        return {
            data: result.items,
            pagination: {
                page: query.page, pageSize: query.pageSize, total: result.total, totalPages: totalPages,hasNext:query.page<totalPages, hasPrevious: query.page > 1
            }
        }

    }
        
}