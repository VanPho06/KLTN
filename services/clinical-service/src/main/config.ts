import type { AccessContextConfig } from '../infrastructure/http/http-clinical-context.js';
export interface ClinicalConfig {
  port: number;
  mongoUri: string;
  access: AccessContextConfig;
  drugCatalogMode?: 'disabled' | 'demo';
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
  if (drugCatalogMode !== 'disabled' && drugCatalogMode !== 'demo')
    throw new Error('CLINICAL_DRUG_CATALOG_MODE chỉ nhận disabled hoặc demo');
  if (drugCatalogMode === 'demo') {
    const u = new URL(mongoUri);
    if (
      env.NODE_ENV === 'production' ||
      u.protocol !== 'mongodb:' ||
      !['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)
    )
      throw new Error('Danh mục DEMO chỉ chạy ngoài production với MongoDB loopback');
  }
  return {
    port,
    mongoUri,
    drugCatalogMode,
    access: { baseUrl: url.origin, sharedKey, timeoutMs: 6000 },
  };
}
