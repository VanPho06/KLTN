import { StaffAccountDetail, StaffAccountReadActor } from "../dtos/staff-account-read.dto.js";
import { StaffAccountReadError } from "../errors/staff-account-read.error.js";
import { StaffAccountReadRepository } from "../ports/staff-account-read.repository.js";
import {  StaffAccountReadAccess } from "../services/staff-account-read-access.js";

export class GetStaffAccountUseCase {
    constructor(private readonly accounts: StaffAccountReadRepository,
        private readonly access: Pick<StaffAccountReadAccess, 'requireFacility'>
    ) { }
    async execute(actor: StaffAccountReadActor, staffId: string): Promise<StaffAccountDetail> {
        const facilityId = await this.access.requireFacility(actor);
        if (typeof staffId !== 'string' || !/^[a-f0-9]{24}$/i.test(staffId)) {
            throw new StaffAccountReadError('INVALID_STAFF_ID', 'staffId phải là ObjectId gồm 24 ký tự hex', 'staffId');
        }
        const account = await this.accounts.findForFacility(facilityId,staffId);
        if(!account) throw new StaffAccountReadError('STAFF_ACCOUNT_NOT_FOUND', "Không tìm thấy tài khoản nhân viên");
        return account;

    }
}