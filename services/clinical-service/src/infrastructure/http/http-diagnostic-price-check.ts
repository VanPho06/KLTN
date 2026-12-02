import type { DiagnosticPriceCheck } from '../../application/ports/diagnostic-price-check.port.js';
import { ClinicalError } from '../../application/errors/clinical.error.js';
export function createDiagnosticPriceCheck(env:NodeJS.ProcessEnv=process.env):DiagnosticPriceCheck|undefined {
 const origin=env.S6_PRICE_BASE_URL?.trim(), key=env.CLINICAL_S6_PRICE_KEY?.trim();
 if(!origin&&!key)return undefined;
 if(!origin||!key||! /^[a-f0-9]{64}$/i.test(key)||[env.ACCESS_S3_SHARED_KEY,env.CLINICAL_S5_SHARED_KEY,env.DIAGNOSTIC_EVENT_HMAC_KEY].some(k=>k?.toLowerCase()===key.toLowerCase()))throw Error('INVALID_CLINICAL_S6_PRICE_CONFIG');
 const u=new URL(origin);
 if(u.username||u.password||u.search||u.hash||u.pathname!=='/'||!(u.protocol==='https:'||u.protocol==='http:'&&env.NODE_ENV!=='production'&&['127.0.0.1','localhost','[::1]'].includes(u.hostname)))throw Error('INVALID_S6_PRICE_ORIGIN');
 return { async check(facilityId,serviceIds){
   const ids=[...new Set(serviceIds)]; if(!ids.length)return;
   let items:unknown;
   try { const r=await fetch(u.origin+'/internal/s3/diagnostic-prices/check',{method:'POST',headers:{'Content-Type':'application/json','x-shms-diagnostic-price-key':key},body:JSON.stringify({facilityId,serviceIds:ids}),redirect:'error',signal:AbortSignal.timeout(5000)});
    if(!r.ok)throw Error('HTTP '+r.status); const raw=await r.text(); if(raw.length>65536)throw Error('Too large'); const data=JSON.parse(raw) as {data?:{items?:unknown}};items=data.data?.items;
    if(!Array.isArray(items)||items.length!==ids.length||items.some(x=>!x||typeof x!=='object'||typeof x.serviceId!=='string'||!ids.includes(x.serviceId)||!['OK','PRICE_NOT_FOUND','PRICE_AMBIGUOUS','ZERO_PRICE'].includes(x.status))||new Set(items.map(x=>x.serviceId)).size!==ids.length)throw Error('Invalid DTO');
   } catch {throw new ClinicalError('CLINICAL_UNAVAILABLE','Chưa xác minh được giá CLS từ S6; lưu nháp và thử lại.');}
   const blocked=(items as {serviceId:string;status:string}[]).filter(x=>x.status!=='OK');
   if(blocked.length)throw new ClinicalError('INVALID_INPUT','Chưa thể phát hành CLS thường quy: có dịch vụ thiếu/trùng giá hoặc giá bằng 0. Liên hệ quản lý bảng giá ('+blocked.map(x=>x.status).join(', ')+').');
 }};
}
