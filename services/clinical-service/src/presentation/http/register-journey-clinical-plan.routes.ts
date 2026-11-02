import { json, type Router } from 'express';
import type { JourneyClinicalPlanUseCases } from '../../application/usecases/journey-clinical-plan.use-cases.js';
import { bearer, requireJson } from './clinical-request.js';

/** Physician-only API, never a service-to-service read shortcut for receptionists. */
export function registerJourneyClinicalPlanRoutes(router:Router, useCases:JourneyClinicalPlanUseCases):void {
  router.get('/visits/:id/journey/clinical-plan',async(req,res)=>{
    const data=await useCases.read(bearer(req),req.params.id,req.query);
    res.json({data});
  });
  router.post('/visits/:id/journey/clinical-plan/approve',requireJson,
    json({limit:'8kb',inflate:false,strict:true}),async(req,res)=>{
      const result=await useCases.approve(bearer(req),req.params.id,req.body,req.query,req.get('idempotency-key'));
      res.status(result.replayed?200:201).json({data:result.plan,replayed:result.replayed});
    });
}
