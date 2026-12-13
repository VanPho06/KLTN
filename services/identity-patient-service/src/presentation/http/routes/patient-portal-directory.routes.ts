import { Router, json, type ErrorRequestHandler } from "express";
import { timingSafeEqual } from "node:crypto";
import {
  PatientPortalDirectoryError,
  type PatientPortalDirectoryUseCase,
} from "../../../application/usecases/patient-portal-directory.use-case.js";
import { AccessAuthenticationError } from "../../../application/errors/access-authentication.error.js";
export function createPatientPortalDirectoryRouter(
  useCase: PatientPortalDirectoryUseCase,
  secret: string,
  contextOnly = false,
) {
  if (!/^[a-f0-9]{64}$/i.test(secret))
    throw new Error("IAM_S2_SHARED_KEY không hợp lệ");
  const key = Buffer.from(secret, "hex"),
    r = Router();
  r.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    const s = req.get("x-shms-service-key");
    if (
      !s ||
      !/^[a-f0-9]{64}$/i.test(s) ||
      !timingSafeEqual(key, Buffer.from(s, "hex"))
    ) {
      res.status(401).json({ error: { code: "INTERNAL_CALLER_UNAUTHORIZED" } });
      return;
    }
    next();
  });
  r.use(
    (req, res, next) => {
      if (!req.is("application/json")) {
        res.status(415).json({ error: { code: "UNSUPPORTED_MEDIA_TYPE" } });
        return;
      }
      if (req.body !== undefined || req.readableEnded) {
        next(
          new Error(
            "Mount patient portal internal router trước parser toàn app",
          ),
        );
        return;
      }
      next();
    },
    json({ limit: "8kb", inflate: false, strict: true }),
  );
  r.post("/context", async (req, res) => {
    if (
      !req.body ||
      typeof req.body !== "object" ||
      Array.isArray(req.body) ||
      Object.keys(req.body).length
    )
      throw new PatientPortalDirectoryError("INVALID_INPUT", "Body phải là {}");
    const token =
      /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i.exec(
        req.get("authorization") ?? "",
      )?.[1];
    if (!token) throw new AccessAuthenticationError("AUTHENTICATION_REQUIRED");
    res.json({ data: await useCase.context(token) });
  });
  if (!contextOnly) r.post("/doctors", async (req, res) => {
    res.json({ data: await useCase.doctors(req.body) });
  });
  const errors: ErrorRequestHandler = (e: unknown, _req, res, next) => {
    if (res.headersSent) {
      next(e);
      return;
    }
    if (e instanceof AccessAuthenticationError) {
      res.status(401).json({ error: { code: e.code, message: e.message } });
      return;
    }
    if (e instanceof PatientPortalDirectoryError) {
      res
        .status(
          e.code === "FORBIDDEN"
            ? 403
            : e.code === "PATIENT_PROFILE_REQUIRED"
              ? 422
              : 400,
        )
        .json({ error: { code: e.code, message: e.message } });
      return;
    }
    const t = e && typeof e === "object" && "type" in e ? e.type : "";
    if (
      [
        "entity.too.large",
        "entity.parse.failed",
        "encoding.unsupported",
        "charset.unsupported",
      ].includes(String(t))
    ) {
      res
        .status(
          t === "entity.too.large"
            ? 413
            : t === "entity.parse.failed"
              ? 400
              : 415,
        )
        .json({ error: { code: "INVALID_INTERNAL_BODY" } });
      return;
    }
    res.status(503).json({ error: { code: "IAM_UNAVAILABLE" } });
  };
  r.use(errors);
  return r;
}
