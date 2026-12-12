// Dữ liệu đọc từ nguồn lưu trữ. Use case sẽ kiểm tra trạng thái và loại tài khoản.
export interface CurrentAccountRecord {
  accountId: string;
  accountType: string;
  status: string;
  tokenVersion: number;
  mustChangePassword?: boolean;
  phone: string | null;
  email: string | null;
  patientId: string | null;
  staffId: string | null;
}

export interface CurrentAccountRepository {
  findById(accountId: string): Promise<CurrentAccountRecord | null>;
}
