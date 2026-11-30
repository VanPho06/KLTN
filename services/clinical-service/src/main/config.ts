import type { AccessContextConfig } from '../infrastructure/http/http-clinical-context.js';
export interface ClinicalConfig {
  port: number;
  mongoUri: string;
  access: AccessContextConfig;
  drugCatalogMode?: 'disabled' | 'demo' | 's5';
  s5DrugCatalog?: {baseUrl:string;sharedKey:string};
}
export function loadClinicalConfig(env: NodeJS.ProcessEnv = process.env): ClinicalConfig {
  const text = env.PORT ?? '3003',
    port = Number(text);
  if (!/^\d+$/.test(text) || !Number.isSafeInteger(port) || port < 1 || port > 65535)
    throw new Error('PORT không hợp lệ');
  const mongoUri = env.MONGODB_URI?.trim();
  if (!mongoUri) throw new Error('Thiếu MONGODB_URI');
  const sharedKey = env.ACCESS_S3_SHARED_KEY ?? '';
  if (!/^[a-f0-9]{64}$/i.test(sharedKey))
    throw new Error('ACCESS_S3_SHARED_KEY phải là 64 ký tự hex');
  const url = new URL(env.ACCESS_BASE_URL ?? 'http://127.0.0.1:3002');
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== '/' ||
    !['http:', 'https:'].includes(url.protocol)
  )
    throw new Error('ACCESS_BASE_URL phải là origin');
  if (
    url.protocol === 'http:' &&
    (env.NODE_ENV === 'production' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
  )
    throw new Error('HTTP chỉ dùng loopback khi phát triển');
  const drugCatalogMode = env.CLINICAL_DRUG_CATALOG_MODE ?? 'disabled';
  if (drugCatalogMode !== 'disabled' && drugCatalogMode !== 'demo' && drugCatalogMode !== 's5')
    throw new Error('CLINICAL_DRUG_CATALOG_MODE chỉ nhận disabled, demo hoặc s5');
  if (drugCatalogMode === 'demo') {
    const u = new URL(mongoUri);
    if (
      env.NODE_ENV === 'production' ||
      u.protocol !== 'mongodb:' ||
      !['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)
    )
      throw new Error('Danh mục DEMO chỉ chạy ngoài production với MongoDB loopback');
  }
  let s5DrugCatalog: {baseUrl:string;sharedKey:string}|undefined;
  if (drugCatalogMode === 's5') {
    // Catalog integration pilot only; full dispensing contract not implemented yet.
    if (env.NODE_ENV === 'production' || env.S5_CATALOG_PILOT !== 'true') throw new Error('S5 catalog pilot requires explicit opt-in outside production');
    const u = new URL(env.PHARMACY_BASE_URL ?? 'http://127.0.0.1:3005');
    const k = env.CLINICAL_S5_SHARED_KEY ?? '';
    if (!['http:','https:'].includes(u.protocol) || !['127.0.0.1','localhost','[::1]'].includes(u.hostname) || u.username || u.password || u.pathname !== '/' || u.search || u.hash || !/^[a-f0-9]{64}$/i.test(k) || k.toLowerCase()===sharedKey.toLowerCase()) throw new Error('Invalid S5 catalog pilot config');
    s5DrugCatalog = {baseUrl:u.origin,sharedKey:k};
  }
  return {
    ...(s5DrugCatalog ? {s5DrugCatalog} : {}),
    port,
    mongoUri,
    drugCatalogMode,
    access: { baseUrl: url.origin, sharedKey, timeoutMs: 6000 },
  };
}
