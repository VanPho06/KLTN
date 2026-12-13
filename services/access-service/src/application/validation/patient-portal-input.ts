import { strictObject } from "./doctor-schedule-input.js";
import { mutationId } from "./catalog-mutation.js";
import { CatalogError } from "../errors/catalog.error.js";
import type { PortalPage, PublicKind } from "../ports/patient-portal.port.js";
export function portalQuery(kind: PublicKind, input: unknown): PortalPage {
  const allowed =
    kind === "facilities"
      ? ["q", "page", "limit", "facilityId"]
      : [
          "facilityId",
          ...(kind === "slots" ? [] : ["q"]),
          "page",
          "limit",
          ...(kind === "specialties" ? [] : ["specialtyId"]),
          ...(kind === "doctors" || kind === "slots" || kind === "services" ? ["serviceId"] : []),
          ...(kind === "slots" ? ["practitionerId", "fromDate", "toDate"] : []),
        ];
  const b = strictObject(input, allowed);
  const positive = (v: unknown, fallback: number, max: number) => {
    if (v === undefined) return fallback;
    if (typeof v !== "string" || !/^\d{1,4}$/.test(v) || +v < 1 || +v > max)
      throw new CatalogError("INVALID_QUERY", "page/limit không hợp lệ");
    return +v;
  };
  const q: PortalPage = {
    page: positive(b.page, 1, 1000),
    limit: positive(b.limit, 20, 50),
  };
  if (kind !== "facilities" || b.facilityId !== undefined) q.facilityId = mutationId(b.facilityId);
  for (const k of ["specialtyId", "serviceId", "practitionerId"] as const)
    if (b[k] !== undefined) q[k] = mutationId(b[k]);
  if (kind === "slots" && !q.serviceId)
    throw new CatalogError(
      "INVALID_QUERY",
      "Cần serviceId để tìm slot phù hợp",
    );
  if (b.q !== undefined) {
    if (
      typeof b.q !== "string" ||
      b.q.length > 100 ||
      /[\u0000-\u001f]/.test(b.q)
    )
      throw new CatalogError("INVALID_QUERY", "q không hợp lệ");
    q.q = b.q.trim();
  }
  for (const k of ["fromDate", "toDate"] as const)
    if (b[k] !== undefined) {
      if (typeof b[k] !== "string")
        throw new CatalogError("INVALID_QUERY", "Ngày phải là chuỗi");
      q[k] = b[k];
    }
  if (kind === "slots" && (!q.fromDate || !q.toDate))
    throw new CatalogError(
      "INVALID_QUERY",
      "Cần fromDate và toDate YYYY-MM-DD",
    );
  return q;
}
