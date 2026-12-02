import { json, type Router } from 'express';
import type { ClinicalObservationUseCases } from '../../application/usecases/clinical-observation.use-cases.js';
import { bearer, requireJson } from './clinical-request.js';
export function registerClinicalObservationRoutes(
  router: Router,
  useCases: ClinicalObservationUseCases,
) {
  const path = '/visits/:id/observations';
  router.get(path, async (req, res) =>
    res.json({ data: await useCases.list(bearer(req), req.params.id, req.query) }),
  );
  router.post(path+'/batch',requireJson,json({limit:'8kb',inflate:false,strict:true}),async(req,res)=>{
    const r=await useCases.batch(bearer(req),req.params.id,req.body,req.get('idempotency-key'),req.query,res.locals.correlationId);
    res.status(r.replayed?200:201).json({data:r.summary,replayed:r.replayed});
  });
  for (const [suffix, action] of [
    ['', 'RECORD'],
    ['/:observationId/corrections', 'CORRECT'],
    ['/:observationId/void', 'VOID'],
  ] as const) {
    router.post(
      path + suffix,
      requireJson,
      json({ limit: '8kb', inflate: false, strict: true }),
      async (req, res) => {
        const result = await useCases.write(
          bearer(req),
          req.params.id,
          action,
          req.body,
          req.get('idempotency-key'),
          req.query,
          res.locals.correlationId,
          req.params.observationId,
        );
        res
          .location(
            `/clinical/visits/${result.summary.observation.visitId}/observations?view=history`,
          )
          .status(result.replayed ? 200 : 201)
          .json({ data: result.summary, replayed: result.replayed });
      },
    );
  }
}
// SHMS Clinical Workspace B patch: 1ef178b997e526948b453e57febb5fc961d5dd8b
