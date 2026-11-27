import 'dotenv/config';
function required(name: string) { const v = process.env[name]?.trim(); if (!v)
    throw Error('Thiếu ' + name); return v; }
function hex(name: string) { const v = required(name); if (!/^[a-f0-9]{64}$/i.test(v))
    throw Error(name + ' phải 64 ký tự hex'); return v; }
function origin(name: string) { const url = new URL(required(name)); if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.pathname !== '/' || url.search || url.hash)
    throw Error(name + ' phải là HTTP origin'); return url.origin; }
export function config() { const port = Number(process.env.PORT ?? 3006); if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw Error('PORT không hợp lệ'); return { port, host: process.env.HOST ?? '127.0.0.1', uri: required('MONGODB_URI'), iam: origin('IAM_BASE_URL'), iamKey: hex('IAM_S6_SHARED_KEY'), access: origin('ACCESS_BASE_URL'), s4: origin('DIAGNOSTICS_BASE_URL'), s4Key: hex('BILLING_S4_SHARED_KEY'), diagnosticKey: hex('DIAGNOSTIC_EVENT_HMAC_KEY'), eventKey: hex('BILLING_EVENT_HMAC_KEY') }; }
