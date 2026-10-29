import { ListStaffAccountsInput, StaffAccountDetail, StaffAccountListItem } from "../dtos/staff-account-read.dto.js";
export type StaffAccountListQuery = Omit<ListStaffAccountsInput, 'page' | 'pageSize'> & {
  page: number;
  pageSize: number;
};

export interface StaffAccountReadRepository {
    listForFacility(facilityId: string, query: StaffAccountListQuery): Promise<{items: StaffAccountListItem[]; total:number}>
     /** ID không tồn tại/khác cơ sở/liên kết account sai đều trả null. */
  findForFacility(facilityId: string, staffId: string): Promise<StaffAccountDetail | null>;
}