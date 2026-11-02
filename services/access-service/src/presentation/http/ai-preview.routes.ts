/** Read-only, local research bridge. Does NOT book or change appointments. */
import { Router, json, type Request } from 'express';
import { Types, type Connection } from 'mongoose';
import type { CatalogAuthorizationPort } from '../../application/ports/catalog-authorization.port.js';
import { CatalogError } from '../../application/errors/catalog.error.js';
import { catalogErrorHandler } from './catalog-error.middleware.js';

function bearer(req: Request): string {
  const match = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i.exec(req.get('authorization') ?? '');
  if (!match?.[1] || match[1].length > 8192) throw new CatalogError('AUTHENTICATION_REQUIRED', 'Thiếu access token STAFF');
  return match[1];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

async function readBoundedJson(response: Response): Promise<unknown> {
  if (!response.headers.get('content-type')?.includes('application/json') || !response.body) throw new Error('Invalid AI content type');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 2 * 1024 * 1024) { await reader.cancel(); throw new Error('AI response too large'); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
}

export function createAiPreviewRouter(authorization: CatalogAuthorizationPort, connection: Connection) {
  const router = Router();
  const enabled = process.env.SHMS_AI_PREVIEW_ENABLED === '1' && process.env.NODE_ENV !== 'production';
  const rawUrl = process.env.SHMS_AI_RESEARCH_URL ?? 'http://127.0.0.1:8017';
  const url = new URL(rawUrl);
  if (enabled && (url.protocol !== 'http:' || !['127.0.0.1','localhost','[::1]'].includes(url.hostname) ||
    url.pathname !== '/' || url.username || url.password || url.search || url.hash)) {
    throw new Error('Research AI URL phải là localhost HTTP origin cho thử nghiệm');
  }
  const ensureEnabled = () => {
    if (!enabled) throw new CatalogError('FORBIDDEN', 'AI demo chưa được bật trên S2');
  };
  const scenarios = () => {
    if (!connection.db || connection.db.databaseName !== 'shms_access') throw new Error('S2 DB unavailable');
    return connection.db.collection('ai_research_scenarios');
  };

  router.get('/scenarios', async (req, res) => {
    ensureEnabled();
    if (Object.keys(req.query).length) throw new CatalogError('INVALID_QUERY', 'Không nhận query');
    const actor = await authorization.authorize(bearer(req), 'apt.schedule.read');
    const documents = await scenarios().find({
      facilityId: new Types.ObjectId(actor.facilityId),
      kind: 'RESEARCH_SIMULATION', syntheticOnly: true, status: 'ACTIVE',
    }, { projection: { title: 1, scenarioId: 1, 'scenario.anchorLocal': 1, createdAt: 1 } }).sort({ createdAt: -1 }).limit(30).toArray();
    res.json({ data: documents.map(d => ({ id: String(d._id), title: d.title, scenarioId: d.scenarioId, anchorLocal: isRecord(d.scenario) && typeof d.scenario.anchorLocal === 'string' ? d.scenario.anchorLocal : null })) });
  });

  router.post('/scenarios/:id/solve', json({ limit: '2kb', strict: true }), async (req, res) => {
    ensureEnabled();
    if (Object.keys(req.query).length) throw new CatalogError('INVALID_QUERY', 'Không nhận query');
    const actor = await authorization.authorize(bearer(req), 'apt.schedule.read');
    const identifier = req.params.id;
    if (typeof identifier !== 'string' || !/^[a-f0-9]{24}$/i.test(identifier)) {
      throw new CatalogError('INVALID_INPUT', 'Scenario ID không hợp lệ');
    }
    const b: unknown = req.body;
    if (!isRecord(b) || Object.keys(b).some(k => !['method', 'maxSeconds', 'maxInitialWaitMinutes'].includes(k)) ||
        (b.method !== 'FCFS' && b.method !== 'CP_SAT')) {
      throw new CatalogError('INVALID_INPUT', 'method chỉ nhận FCFS hoặc CP_SAT');
    }
    const method = b.method;
    if (b.maxSeconds !== undefined && (typeof b.maxSeconds !== 'number' || !Number.isFinite(b.maxSeconds) || b.maxSeconds < 0.1 || b.maxSeconds > 10)) {
      throw new CatalogError('INVALID_INPUT', 'maxSeconds phải từ 0.1 đến 10');
    }
    if (b.maxInitialWaitMinutes !== undefined && (!Number.isInteger(b.maxInitialWaitMinutes) ||
        (b.maxInitialWaitMinutes as number) < 0 || (b.maxInitialWaitMinutes as number) > 1440 || method !== 'CP_SAT')) {
      throw new CatalogError('INVALID_INPUT', 'Giới hạn chờ chỉ áp dụng CP_SAT, số nguyên 0–1440');
    }
    const doc = await scenarios().findOne({
      _id: new Types.ObjectId(identifier), facilityId: new Types.ObjectId(actor.facilityId),
      kind: 'RESEARCH_SIMULATION', syntheticOnly: true, status: 'ACTIVE',
    });
    if (!doc || !isRecord(doc.scenario) || doc.scenario.scenarioId !== doc.scenarioId) {
      throw new CatalogError('CATALOG_NOT_FOUND', 'Không tìm thấy kịch bản mô phỏng tại cơ sở');
    }
    const payload = JSON.stringify({
      acknowledgeSyntheticOnly: true, method, scenario: doc.scenario,
      ...(b.maxSeconds === undefined ? {} : { maxSeconds: b.maxSeconds }),
      ...(b.maxInitialWaitMinutes === undefined ? {} : { maxInitialWaitMinutes: b.maxInitialWaitMinutes }),
    });
    if (Buffer.byteLength(payload, 'utf8') > 240 * 1024) {
      throw new CatalogError('INVALID_INPUT', 'Kịch bản vượt giới hạn dữ liệu của AI');
    }
    try {
      const response = await fetch(`${url.origin}/v1/research/schedules/solve`, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15_000),
        headers: { 'Content-Type': 'application/json' }, body: payload,
      });
      const result = await readBoundedJson(response);
      if (!response.ok || !isRecord(result) || result.syntheticDemoOnly !== true || result.writesS2 !== false ||
          result.productionReady !== false || !isRecord(result.result) || result.scenarioId !== doc.scenarioId) {
        res.status(502).json({ error: { code: 'AI_REJECTED', message: 'AI từ chối hoặc trả kết quả không hợp lệ' } });
        return;
      }
      res.json({ data: result });
    } catch (error: unknown) {
      console.error('AI_PREVIEW_UNAVAILABLE', error instanceof Error ? error.name : 'unknown');
      res.status(503).json({ error: { code: 'AI_UNAVAILABLE', message: 'AI demo chưa sẵn sàng. Kiểm tra FastAPI localhost:8017' } });
    }
  });
  router.use(catalogErrorHandler);
  return router;
}
