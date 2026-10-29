import type { AuthenticateAccessTokenUseCase } from "./authenticate-access-token.use-case.js";
import type { PatientPortalDirectoryRepository } from "../ports/patient-portal-directory.port.js";
export class PatientPortalDirectoryError extends Error {
  constructor(
    public readonly code:
      | "INVALID_INPUT"
      | "FORBIDDEN"
      | "PATIENT_PROFILE_REQUIRED",
    message: string,
  ) {
    super(message);
  }
}
export function portalId(v: unknown): string {
  if (typeof v !== "string" || !/^[a-f0-9]{24}$/i.test(v))
    throw new PatientPortalDirectoryError("INVALID_INPUT", "ID không hợp lệ");
  return v.toLowerCase();
}
export class PatientPortalDirectoryUseCase {
  constructor(
    private readonly auth: Pick<AuthenticateAccessTokenUseCase, "execute">,
    private readonly repository: PatientPortalDirectoryRepository,
  ) {}
  async context(token: string) {
    const account = await this.auth.execute(token);
    if (account.accountType !== "PATIENT")
      throw new PatientPortalDirectoryError(
        "FORBIDDEN",
        "Chỉ dành cho tài khoản người bệnh",
      );
    if (!account.patientId)
      throw new PatientPortalDirectoryError(
        "PATIENT_PROFILE_REQUIRED",
        "Vui lòng hoàn thiện hồ sơ người bệnh",
      );
    const patient = await this.repository.patient(portalId(account.patientId));
    if (!patient)
      throw new PatientPortalDirectoryError(
        "PATIENT_PROFILE_REQUIRED",
        "Hồ sơ chưa hoạt động hoặc đã hợp nhất",
      );
    return { contractVersion: 1, accountId: account.accountId, ...patient };
  }
  async doctors(input: unknown) {
    if (!input || typeof input !== "object" || Array.isArray(input))
      throw new PatientPortalDirectoryError(
        "INVALID_INPUT",
        "Body không hợp lệ",
      );
    const b = input as Record<string, unknown>;
    // [DYNAMIC_DIRECTORY] LIST chỉ dành cho cuộc gọi S2 có shared key:
    // giữ nguyên nhánh {facilityId, ids} phục vụ kiểm tra bác sĩ khi ghi lịch.
    if (b.operation === "LIST") {
      if (
        Object.keys(b).some((k) => !["facilityId", "operation", "page", "limit"].includes(k)) ||
        !Number.isSafeInteger(b.page) ||
        !Number.isSafeInteger(b.limit) ||
        (b.page as number) < 1 ||
        (b.page as number) > 1000 ||
        (b.limit as number) < 1 ||
        (b.limit as number) > 50
      )
        throw new PatientPortalDirectoryError("INVALID_INPUT", "Phân trang bác sĩ không hợp lệ");
      const facilityId = portalId(b.facilityId);
      return {
        contractVersion: 1,
        facilityId,
        ...(await this.repository.listDoctors(facilityId, b.page as number, b.limit as number)),
      };
    }
    if (
      Object.keys(b).some((k) => !["facilityId", "ids"].includes(k)) ||
      !Array.isArray(b.ids) ||
      b.ids.length > 100
    )
      throw new PatientPortalDirectoryError(
        "INVALID_INPUT",
        "Danh sách tối đa 100 bác sĩ",
      );
    return {
      contractVersion: 1,
      facilityId: portalId(b.facilityId),
      items: await this.repository.doctors(portalId(b.facilityId), [
        ...new Set(b.ids.map(portalId)),
      ]),
    };
  }
}
