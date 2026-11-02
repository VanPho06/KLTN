import { Router, json, type Request, type RequestHandler } from 'express';
import type { JourneyRequestUseCases } from '../../application/usecases/journey-request.use-cases.js';
import type { GetJourneyOperationalSnapshotUseCase } from '../../application/usecases/get-journey-operational-snapshot.use-case.js';
import { CatalogError } from '../../application/errors/catalog.error.js';
import { catalogErrorHandler } from './catalog-error.middleware.js';
import { GetJourneyFacilityDayEvidenceUseCase } from '../../application/usecases/get-journey-facility-day-evidence.use-case.js';
import { GetJourneyPractitionerProofUseCase } from '../../application/usecases/get-journey-practitioner-proof.use-case.js';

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
    res.status(415).json({error:{code:'UNSUPPORTED_MEDIA_TYPE',message:'Yêu cầu application/json'}});
    return;
  }
  if (req.body !== undefined || req.readableEnded) {
    res.status(500).json({error:{code:'HTTP_CONFIGURATION_ERROR',message:'Mount router trước JSON parser toàn app'}});
    return;
  }
  next();
};

/** Existing D1 endpoints and payloads unchanged. D2 endpoint is optional, read-only. */
export function createJourneyRequestRouter(
useCases: JourneyRequestUseCases, snapshot?: GetJourneyOperationalSnapshotUseCase, journeyFacilityDay?: GetJourneyFacilityDayEvidenceUseCase, practitionerProof?: GetJourneyPractitionerProofUseCase,
) {
  const router = Router();
  router.post('/visits/:id/request', requireJson, json({limit:'3kb',strict:true,inflate:false}), async(req,res)=>{
    const result=await useCases.register(bearer(req),req.params.id,req.body,res.locals.correlationId);
    res.status(result.replayed?200:201).json(result);
  });
  router.get('/visits/:id/request', async(req,res)=>{
    if(Object.keys(req.query).length)throw new CatalogError('INVALID_QUERY','Không nhận query');
    res.json({data:await useCases.read(bearer(req),req.params.id)});
  });
  if (snapshot) router.get('/visits/:id/snapshot', async(req,res)=>{
    if(Object.keys(req.query).length)throw new CatalogError('INVALID_QUERY','Không nhận query');
    res.json({data:await snapshot.execute(bearer(req),req.params.id)});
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
if (practitionerProof) router.get('/visits/:id/practitioners/evidence', async (req,res)=>{
     if(Object.keys(req.query).length) throw new CatalogError('INVALID_QUERY','Không nhận query');
     res.json({data:await practitionerProof.execute(bearer(req),req.params.id)});
   });
  router.use(catalogErrorHandler);
  return router;
}
