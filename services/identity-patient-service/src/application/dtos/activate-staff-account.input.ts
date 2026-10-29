export interface ActivateStaffAccountInput {
  challengeId: string;
  code: string;
  newPassword: string;
}

// Controller tạo context từ request; không lấy các giá trị này từ req.body.
export interface StaffActivationContext {
  ip: string;
  requestId: string;
}

export interface ActivatedStaffAccount {
  accountId: string;
  accountType: 'STAFF';
  status: 'ACTIVE';
}
