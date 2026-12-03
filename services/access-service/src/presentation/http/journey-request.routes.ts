import { Router, json, type Request, type RequestHandler } from 'express';
import type { JourneyRequestUseCases } from '../../application/usecases/journey-request.use-cases.js';
import type { GetJourneyOperationalSnapshotUseCase } from '../../application/usecases/get-journey-operational-snapshot.use-case.js';
import { CatalogError } from '../../application/errors/catalog.error.js';
import { catalogErrorHandler } from './catalog-error.middleware.js';
import { GetJourneyFacilityDayEvidenceUseCase } from '../../application/usecases/get-journey-facility-day-evidence.use-case.js';
import { GetJourneyPractitionerProofUseCase } from '../../application/usecases/get-journey-practitioner-proof.use-case.js';
import { GetJourneyClinicalCatalogProofUseCase } from '../../application/usecases/get-journey-clinical-catalog-proof.use-case.js';
import { GetJourneyResourceOccupancyUseCase } from '../../application/usecases/get-journey-resource-occupancy.use-case.js';
import { RunJourneyAiPilotPreviewUseCase } from '../../application/usecases/run-journey-ai-pilot-preview.use-case.js';
import { JourneyAiApplyUseCase } from '../../application/usecases/journey-ai-apply.use-case.js';

function bearer(req: Request): string {
  const token = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i
    .exec(req.get('authorization') ?? '')?.[1];
  if (!token || token.length > 8192)
    throw new CatalogError('AUTHENTICATION_REQUIRED', 'Thiếu access token');
  return token;
}
const requireJson: RequestHandler = (req, res, next) => {
  bearer(req);
  if (Object.keys(req.query).length) throw new CatalogError('INVALID_QUERY', 'Không nhận query');
  if (!req.is('application/json')) {
    res.status(415).json({ error: { code: 'UNSUPPORTED_MEDIA_TYPE', message: 'Yêu cầu application/json' } });
    return;
  }
  if (req.body !== undefined || req.readableEnded) {
    res.status(500).json({ error: { code: 'HTTP_CONFIGURATION_ERROR', message: 'Mount router trước JSON parser toàn app' } });
    return;
  }
  next();
};

/** Existing D1 endpoints and payloads unchanged. D2 endpoint is optional, read-only. */
export function createJourneyRequestRouter(
  useCases: JourneyRequestUseCases, snapshot?: GetJourneyOperationalSnapshotUseCase, journeyFacilityDay?: GetJourneyFacilityDayEvidenceUseCase,
  practitionerProof?: GetJourneyPractitionerProofUseCase, clinicalProof?: GetJourneyClinicalCatalogProofUseCase, occupancyProof?: GetJourneyResourceOccupancyUseCase,
  journeyPreview?: RunJourneyAiPilotPreviewUseCase, journeyApply?: JourneyAiApplyUseCase
) {
  const router = Router();
  router.post('/visits/:id/request', requireJson, json({ limit: '3kb', strict: true, inflate: false }), async (req, res) => {
    const result = await useCases.register(bearer(req), req.params.id, req.body, res.locals.correlationId);
    res.status(result.replayed ? 200 : 201).json(result);
  });
  router.get('/visits/:id/request', async (req, res) => {
    if (Object.keys(req.query).length) throw new CatalogError('INVALID_QUERY', 'Không nhận query');
    res.json({ data: await useCases.read(bearer(req), req.params.id) });
  });
  if (snapshot) router.get('/visits/:id/snapshot', async (req, res) => {
    if (Object.keys(req.query).length) throw new CatalogError('INVALID_QUERY', 'Không nhận query');
    res.json({ data: await snapshot.execute(bearer(req), req.params.id) });
  });
  if (journeyFacilityDay) {
    router.get('/day/:date/evidence', async (req, res) => {
      if (Object.keys(req.query).length) {
        throw new CatalogError(
          'INVALID_QUERY',
          'Không nhận query'
        );
      }

      const data = await journeyFacilityDay.execute(
        bearer(req),
        req.params.date
      );

      res.status(200).json({ data });
    });
  }
  if (practitionerProof) router.get('/visits/:id/practitioners/evidence', async (req, res) => {
    if (Object.keys(req.query).length) throw new CatalogError('INVALID_QUERY', 'Không nhận query');
    res.json({ data: await practitionerProof.execute(bearer(req), req.params.id) });
  });
  if (clinicalProof) {
    router.get(
      '/visits/:id/clinical-proof',
      async (req, res) => {
        if (Object.keys(req.query).length !== 0) {
          throw new CatalogError(
            'INVALID_QUERY',
            'Endpoint không nhận query',
          );
        }

        const result = await clinicalProof.execute(
          bearer(req),
          req.params.id,
        );

        // HTTP chỉ công bố trạng thái kiểm chứng.
        // Không công bố chi tiết Clinical Plan cho lễ tân.
        if (result.status === 'BLOCKED') {
          res.json({
            data: {
              status: 'BLOCKED',
              blockers: result.blockers,
              previewOnly: true,
              readyForApply: false,
            },
          });
          return;
        }

        res.json({
          data: {
            status: 'VERIFIED',
            blockers: [],
            planId: result.planId,
            stepCount: result.stepCount,
            catalogProofHash: result.catalogProofHash,
            previewOnly: true,
            readyForApply: false,
          },
        });
      },
    );
  }
  if (occupancyProof) {
    router.get(
      '/visits/:id/occupancy/evidence',
      async (req, res) => {
        if (Object.keys(req.query).length) {
          throw new CatalogError(
            'INVALID_QUERY',
            'Không nhận query'
          );
        }

        const data = await occupancyProof.execute(
          bearer(req),
          req.params.id
        );

        res.json({ data });
      }
    );
  }
  if (journeyPreview) {
    router.post(
      '/visits/:id/ai-preview',
      json({ limit: '256b', strict: true, inflate: false }),
      async (req, res) => {
        if (
          Object.keys(req.query).length ||
          !req.is('application/json') ||
          !req.body ||
          typeof req.body !== 'object' ||
          Array.isArray(req.body) ||
          Object.keys(req.body).length > 0
        ) {
          throw new CatalogError(
            'INVALID_INPUT',
            'AI Preview không nhận tham số tùy ý'
          );
        }

        const data = await journeyPreview.execute(
          bearer(req),
          req.params.id
        );

        res.json({ data });
      }
    );
  }
  if (journeyPreview) router.post('/visits/:id/ai-batch-preview', requireJson,
    json({ limit: '256b', strict: true, inflate: false }), async (req,res) => {
      if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body) || Object.keys(req.body).length)
        throw new CatalogError('INVALID_INPUT','Yêu cầu body {}');
      res.json({ data: await journeyPreview.executeBatch(bearer(req),req.params.id) });
    });
  // =======================================================
  // D4.1 – AI JOURNEY APPLY
  // =======================================================

  if (journeyApply) {

    // 1. Chạy AI và lưu Proposal
    router.post(
      '/visits/:id/ai-proposals',
      requireJson,
      json({ limit: '256b', strict: true, inflate: false }),
      async (req, res) => {
        if (
          !req.body ||
          typeof req.body !== 'object' ||
          Array.isArray(req.body) ||
          Object.keys(req.body).length !== 0
        ) {
          throw new CatalogError(
            'INVALID_INPUT',
            'Yêu cầu body {}'
          );
        }

        const data = await journeyApply.create(
          bearer(req),
          req.params.id
        );

        res.status(data.proposalId ? 201 : 200).json({ data });
      }
    );

    // 2. Lấy Proposal mới nhất của Visit
    router.get(
      '/visits/:id/ai-proposals/latest',
      async (req, res) => {
        if (Object.keys(req.query).length !== 0) {
          throw new CatalogError(
            'INVALID_QUERY',
            'Không nhận query'
          );
        }

        const data = await journeyApply.latest(
          bearer(req),
          req.params.id
        );

        res.json({ data });
      }
    );

    // 3. Xác nhận Apply và đặt lịch vào S2
    router.post(
      '/visits/:id/ai-proposals/:proposalId/apply',
      requireJson,
      json({ limit: '256b', strict: true, inflate: false }),
      async (req, res) => {
        if (
          !req.body ||
          typeof req.body !== 'object' ||
          Array.isArray(req.body) ||
          Object.keys(req.body).length !== 0
        ) {
          throw new CatalogError(
            'INVALID_INPUT',
            'Yêu cầu body {}'
          );
        }

        const result = await journeyApply.apply(
          bearer(req),
          req.params.id,
          req.params.proposalId,
          req.get('idempotency-key'),
          res.locals.correlationId
        );

        res.status(200).json(result);
      }
    );

    // 4. Đọc tiến độ hành trình đã Apply
    router.get(
      '/visits/:id/ai-execution',
      async (req, res) => {
        if (Object.keys(req.query).length !== 0) {
          throw new CatalogError(
            'INVALID_QUERY',
            'Không nhận query'
          );
        }

        const data = await journeyApply.readExecution(
          bearer(req),
          req.params.id
        );

        res.json({ data });
      }
    );
  }
  router.use(catalogErrorHandler);
  return router;
}
