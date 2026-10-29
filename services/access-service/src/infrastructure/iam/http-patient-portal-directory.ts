import type { IamCatalogConfig } from "./http-catalog-authorization.js";
import type {
  PatientDirectory,
  PatientContext,
} from "../../application/ports/patient-portal.port.js";
import type { PractitionerView } from "../../application/ports/doctor-schedule.repository.js";
import { CatalogError } from "../../application/errors/catalog.error.js";
const obj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const id = (v: unknown): v is string =>
  typeof v === "string" && /^[a-f0-9]{24}$/.test(v);
const text = (v: unknown, max: number): v is string =>
  typeof v === "string" && v.length > 0 && v.length <= max;
const version = (v: unknown): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
export class HttpPatientPortalDirectory implements PatientDirectory {
  constructor(private readonly config: IamCatalogConfig) {}
  private async call(
    path: string,
    body: object,
    token?: string,
  ): Promise<Record<string, unknown>> {
    try {
      const r = await fetch(
        `${this.config.baseUrl}/internal/s2/patient-portal/${path}`,
        {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.timeout(this.config.timeoutMs),
          headers: {
            "Content-Type": "application/json",
            "X-SHMS-Service-Key": this.config.sharedKey,
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify(body),
        },
      );
      if (
        !r.body ||
        !r.headers.get("content-type")?.includes("application/json")
      )
        throw new Error("Invalid response");
      const reader = r.body.getReader(),
        chunks: Uint8Array[] = [];
      let n = 0;
      try {
        for (;;) {
          const x = await reader.read();
          if (x.done) break;
          n += x.value.length;
          if (n > 131072) {
            await reader.cancel();
            throw new Error("Response too large");
          }
          chunks.push(x.value);
        }
      } finally {
        reader.releaseLock();
      }
      const b: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      const code = obj(b) && obj(b.error) ? b.error.code : null;
      if (
        r.status === 401 &&
        [
          "AUTHENTICATION_REQUIRED",
          "INVALID_ACCESS_TOKEN",
          "ACCESS_TOKEN_EXPIRED",
        ].includes(String(code))
      )
        throw new CatalogError(
          "INVALID_ACCESS_TOKEN",
          "Phiên đăng nhập không hợp lệ",
        );
      if (r.status === 403 && code === "FORBIDDEN")
        throw new CatalogError(
          "FORBIDDEN",
          "Chỉ dành cho tài khoản người bệnh",
        );
      if (r.status === 422 && code === "PATIENT_PROFILE_REQUIRED")
        throw new CatalogError(
          "PATIENT_NOT_ELIGIBLE",
          "Vui lòng hoàn thiện hồ sơ người bệnh ACTIVE được liên kết tài khoản",
        );
      if (
        r.status !== 200 ||
        !obj(b) ||
        !obj(b.data) ||
        b.data.contractVersion !== 1
      )
        throw new Error("Invalid contract");
      return b.data;
    } catch (e) {
      if (e instanceof CatalogError) throw e;
      throw new CatalogError(
        "IAM_UNAVAILABLE",
        "Chưa thể xác minh hồ sơ với S1",
      );
    }
  }
  async context(token: string): Promise<PatientContext> {
    const d = await this.call("context", {}, token);
    if (
      !id(d.accountId) ||
      !id(d.patientId) ||
      !id(d.facilityId) ||
      !text(d.patientCode, 100) ||
      !text(d.fullName, 200) ||
      !version(d.patientVersion)
    )
      throw new CatalogError(
        "IAM_UNAVAILABLE",
        "Context người bệnh không hợp lệ",
      );
    return {
      accountId: d.accountId,
      patientId: d.patientId,
      facilityId: d.facilityId,
      patientCode: d.patientCode,
      fullName: d.fullName,
      patientVersion: d.patientVersion,
    };
  }
  async doctors(
    facilityId: string,
    ids: string[],
  ): Promise<PractitionerView[]> {
    if (!ids.length) return [];
    const d = await this.call("doctors", { facilityId, ids });
    if (
      d.facilityId !== facilityId ||
      !Array.isArray(d.items) ||
      d.items.length > ids.length
    )
      throw new CatalogError(
        "IAM_UNAVAILABLE",
        "Danh sách bác sĩ không hợp lệ",
      );
    return this.parseDoctors(d.items, ids);
  }

  // [DYNAMIC_DIRECTORY] Đọc toàn bộ bác sĩ DOCTOR/ACTIVE theo facilityId từ S1.
  // Phân trang có giới hạn và lỗi rõ ràng nếu dữ liệu vượt ngưỡng (không trả thiếu âm thầm).
  async listDoctors(facilityId: string): Promise<PractitionerView[]> {
    const all: PractitionerView[] = [];
    const seen = new Set<string>();
    const limit = 50;
    for (let page = 1; page <= 100; page++) {
      const d = await this.call("doctors", {
        operation: "LIST", facilityId, page, limit,
      });
      if (
        d.facilityId !== facilityId ||
        d.page !== page ||
        d.limit !== limit ||
        typeof d.hasMore !== "boolean" ||
        !Array.isArray(d.items) ||
        d.items.length > limit ||
        (d.hasMore && d.items.length !== limit)
      )
        throw new CatalogError("IAM_UNAVAILABLE", "Phân trang bác sĩ không hợp lệ");
      const items = this.parseDoctors(d.items);
      for (const doctor of items) {
        if (seen.has(doctor.practitionerId))
          throw new CatalogError("IAM_UNAVAILABLE", "Bác sĩ bị trùng khi phân trang");
        seen.add(doctor.practitionerId);
        all.push(doctor);
      }
      if (!d.hasMore) return all;
    }
    throw new CatalogError("IAM_UNAVAILABLE", "Danh sách bác sĩ vượt giới hạn 5000 bản ghi; cần bổ sung phân trang lọc phía IAM");
  }

  private parseDoctors(items: unknown[], allowedIds?: readonly string[]): PractitionerView[] {
    const seen = new Set<string>();
    return items.map((v: unknown) => {
      if (
        !obj(v) ||
        !id(v.practitionerId) ||
        (allowedIds !== undefined && !allowedIds.includes(v.practitionerId)) ||
        seen.has(v.practitionerId) ||
        !text(v.staffCode, 100) ||
        !text(v.fullName, 200) ||
        (v.departmentId !== null && !id(v.departmentId)) ||
        !Array.isArray(v.specialtyIds) ||
        v.specialtyIds.length > 100 ||
        !v.specialtyIds.every(id) ||
        !version(v.staffVersion)
      )
        throw new CatalogError("IAM_UNAVAILABLE", "Bác sĩ không hợp lệ");
      seen.add(v.practitionerId);
      return {
        practitionerId: v.practitionerId,
        staffCode: v.staffCode,
        fullName: v.fullName,
        departmentId: v.departmentId as string | null,
        specialtyIds: v.specialtyIds as string[],
        staffVersion: v.staffVersion,
      };
    });
  }
}
