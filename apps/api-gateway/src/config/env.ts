import 'dotenv/config';
import { access } from 'fs';

function required(name: string): string {
  const value = process.env[name]?.trim();

  if (!value) {
    throw new Error(`Thiếu biến môi trường: ${name}`);
  }

  return value;
}

function readHttpOrigin(name: string): string {
  const url = new URL(required(name));

  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  ) {
    throw new Error(`${name} phải là địa chỉ HTTP gốc hợp lệ`);
  }

  return url.origin;
}

const port = Number(required('PORT'));

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT phải là số nguyên từ 1 đến 65535');
}

export const env = {
  port,

  webOrigin: readHttpOrigin('WEB_ORIGIN'),

  identityPatientServiceUrl: readHttpOrigin(
    'IDENTITY_PATIENT_SERVICE_URL'
  ),

  accessServiceUrl: readHttpOrigin(
    'ACCESS_SERVICE_URL'
  ),

  clinicalServiceUrl: readHttpOrigin(
    'CLINICAL_SERVICE_URL'
  ),

  diagnosticsServiceUrl: readHttpOrigin(
    'DIAGNOSTICS_SERVICE_URL'
  ),

  pharmacyServiceUrl: process.env.PHARMACY_SERVICE_URL?.trim() ? readHttpOrigin('PHARMACY_SERVICE_URL') : null,

  billingServiceUrl: readHttpOrigin(
    'BILLING_SERVICE_URL'
  ),
};