import {Router} from 'express';
import type {OperationsReportUseCase} from '../../application/usecases/operations-report.use-case.js';
import {ReportError} from '../../domain/supervision/operations-report.policy.js';
import {catalogErrorHandler} from './catalog-error.middleware.js';
export function createOperationsReportRouter(useCase:OperationsReportUseCase){const r=Router();const buckets=new Map<string,{end:number;n:number}>();let sweep=0;
 r.get('/',async(q,s,next)=>{s.set('Cache-Control','no-store, private');try{const now=Date.now();if(now-sweep>60000){for(const [k,b] of buckets)if(b.end<=now)buckets.delete(k);sweep=now;}const key=q.ip??q.socket.remoteAddress??'unknown';let b=buckets.get(key);if(!b||b.end<=now){if(!b&&buckets.size>=10000)throw new ReportError(429,'RATE_LIMITED','Vui lòng thử lại sau');b={end:now+60000,n:0};buckets.set(key,b);}if(++b.n>90)throw new ReportError(429,'RATE_LIMITED','Vui lòng thử lại sau');const token=/^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i.exec(q.get('authorization')??'')?.[1];if(!token||token.length>8192)throw new ReportError(401,'AUTHENTICATION_REQUIRED','Vui lòng đăng nhập');s.json({data:await useCase.execute(token,q.query)});}catch(e){if(e instanceof ReportError){s.status(e.status).json({error:{code:e.code,message:e.message}});return;}next(e);}});r.use(catalogErrorHandler);return r;
}
