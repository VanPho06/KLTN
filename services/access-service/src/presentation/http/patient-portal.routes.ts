import { Router, json, type Request, type RequestHandler } from "express";
import { randomUUID } from "node:crypto";
import type { PatientPortalUseCases } from "../../application/usecases/patient-portal.use-cases.js";
import { CatalogError } from "../../application/errors/catalog.error.js";
import { catalogErrorHandler } from "./catalog-error.middleware.js";
function bearer(req: Request) {
  const token =
    /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i.exec(
      req.get("authorization") ?? "",
    )?.[1];
  if (!token || token.length > 8192)
    throw new CatalogError("AUTHENTICATION_REQUIRED", "Vui lòng đăng nhập");
  return token;
}
function emptyQuery(req: Request) {
  if (Object.keys(req.query).length)
    throw new CatalogError("INVALID_QUERY", "Endpoint không nhận query");
}
// In-process protection for this module. Configure gateway limits for multi-instance deployments.
function limiter(): RequestHandler {
  const buckets = new Map<
    string,
    { until: number; reads: number; writes: number }
  >();
  let lastSweep = 0;
  return (req, res, next) => {
    const now = Date.now();
    if (now - lastSweep > 60000) {
      for (const [k, v] of buckets) if (v.until <= now) buckets.delete(k);
      lastSweep = now;
    }
    const key = req.ip ?? req.socket.remoteAddress ?? "unknown";
    let b = buckets.get(key);
    if (!b || b.until <= now) {
      if (!b && buckets.size >= 10000) {
        res.status(429).json({ error: { code: "RATE_LIMITED" } });
        return;
      }
      b = { until: now + 60000, reads: 0, writes: 0 };
      buckets.set(key, b);
    }
    const write = req.method !== "GET";
    if ((write ? ++b.writes : ++b.reads) > (write ? 20 : 120)) {
      res
        .set("Retry-After", String(Math.ceil((b.until - now) / 1000)))
        .status(429)
        .json({
          error: { code: "RATE_LIMITED", message: "Vui lòng thử lại sau" },
        });
      return;
    }
    next();
  };
}
export function createPatientPortalRouter(useCases: PatientPortalUseCases,historyRouter?:ReturnType<typeof Router>) {
  const r = Router();
  r.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (!res.locals.correlationId) res.locals.correlationId = randomUUID();
    res.set("X-Request-Id", res.locals.correlationId);
    next();
  }, limiter());
  if(historyRouter)r.use(historyRouter);
  for (const kind of [
    "facilities",
    "specialties",
    "services",
    "doctors",
    "slots",
  ] as const)
    r.get(
      (["doctors", "slots"].includes(kind) ? "/" : "/catalog/") + kind,
      async (req, res) =>
        res.json({ data: await useCases.publicList(kind, req.query) }),
    );
  r.get("/prices", async(req,res)=>{res.json({data:await useCases.price(req.query)});});
  r.get("/appointments", async (req, res) =>
    res.json({ data: await useCases.list(bearer(req), req.query) }),
  );
  r.get("/appointments/:id", async (req, res) => {
    emptyQuery(req);
    res.json({ data: await useCases.detail(bearer(req), req.params.id) });
  });
  const guard: RequestHandler = (req, res, next) => {
    bearer(req);
    emptyQuery(req);
    if (!req.is("application/json")) {
      res
        .status(415)
        .json({
          error: {
            code: "UNSUPPORTED_MEDIA_TYPE",
            message: "Yêu cầu application/json",
          },
        });
      return;
    }
    if (req.body !== undefined || req.readableEnded) {
      next(new Error("Mount patient router trước parser toàn app"));
      return;
    }
    next();
  };
  const parse = json({ limit: "8kb", inflate: false, strict: true });
  r.post("/appointments", guard, parse, async (req, res) => {
    const x = await useCases.create(
      bearer(req),
      req.body,
      req.get("idempotency-key"),
      res.locals.correlationId,
    );
    res
      .status(x.replayed ? 200 : 201)
      .json({ data: x.booking, replayed: x.replayed });
  });
  r.post("/appointments/:id/reschedule", guard, parse, async (req, res) => {
    const x = await useCases.reschedule(
      bearer(req),
      req.params.id,
      req.body,
      req.get("idempotency-key"),
      res.locals.correlationId,
    );
    res.json({ data: x.summary, replayed: x.replayed });
  });
  r.post("/appointments/:id/cancel", guard, parse, async (req, res) => {
    const x = await useCases.cancel(
      bearer(req),
      req.params.id,
      req.body,
      res.locals.correlationId,
    );
    res.json({ data: x.item, changed: x.changed });
  });
  r.use(catalogErrorHandler);
  return r;
}
