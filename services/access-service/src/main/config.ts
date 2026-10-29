import type { IamCatalogConfig } from '../infrastructure/iam/http-catalog-authorization.js';
export interface AccessConfig { port: number; mongoUri: string; iam: IamCatalogConfig; }
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AccessConfig {
  const portText = env.PORT ?? '3002'; const port = Number(portText);
  if (!/^\d+$/.test(portText) || !Number.isSafeInteger(port) || port < 1 || port > 65535) throw new Error('PORT không hợp lệ');
  const mongoUri = env.MONGODB_URI?.trim(); if (!mongoUri) throw new Error('Thiếu MONGODB_URI');
  const sharedKey = env.IAM_S2_SHARED_KEY ?? '';
  if (!/^[a-f0-9]{64}$/i.test(sharedKey)) throw new Error('IAM_S2_SHARED_KEY phải có 64 ký tự hex');
  const baseUrl = new URL(env.IAM_BASE_URL ?? 'http://127.0.0.1:3001');
  if (baseUrl.username || baseUrl.password || baseUrl.search || baseUrl.hash || baseUrl.pathname !== '/' ||
      !['http:', 'https:'].includes(baseUrl.protocol)) throw new Error('IAM_BASE_URL phải là origin hợp lệ');
  if (baseUrl.protocol === 'http:' && (env.NODE_ENV === 'production' || !['127.0.0.1','localhost','[::1]'].includes(baseUrl.hostname))) {
    throw new Error('HTTP cho IAM chỉ được dùng loopback khi phát triển; production cần HTTPS');
  }
  return { port, mongoUri, iam: { baseUrl: baseUrl.origin, sharedKey, timeoutMs: 3000 } };
}
