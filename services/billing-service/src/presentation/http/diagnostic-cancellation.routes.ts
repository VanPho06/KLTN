import { json,type Express } from 'express';
import type { BillingStore,ClockIds } from '../../application/ports/store.port.js';
import { DiagnosticCancellationUseCase } from '../../application/usecases/diagnostic-cancellation.use-case.js';
import { validKey,keyMatches } from '../../domain/diagnostic-cancellation.contract.js';
import { check } from '../../domain/errors.js';
export function registerDiagnosticCancellation(app:Express,store:BillingStore,clock:ClockIds){
 const key=process.env.DIAGNOSTIC_CANCEL_S3_S6_KEY,proofKey=process.env.DIAGNOSTIC_CANCEL_PROOF_KEY;
 if(!key&&!proofKey)return;
 if(!validKey(key)||!validKey(proofKey)||key.toLowerCase()===proofKey.toLowerCase())throw Error('INVALID_DIAGNOSTIC_CANCELLATION_KEYS');
 const useCase=new DiagnosticCancellationUseCase(store,clock);
 app.post('/internal/s3/diagnostic-cancellations',json({limit:'8kb',strict:true,inflate:false}),async(q,r)=>{
   check(keyMatches(key,q.get('x-shms-cancellation-key')),'FORBIDDEN','Service key không hợp lệ',403);
   check(q.is('application/json'),'UNSUPPORTED_MEDIA_TYPE','Cần application/json',415);
   r.set('Cache-Control','no-store');r.json({data:await useCase.execute(q.body,proofKey)});
 });
}
