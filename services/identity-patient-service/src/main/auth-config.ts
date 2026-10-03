import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { config as loadEnv } from 'dotenv';

import type {
  PasswordLoginPolicy,
} from '../application/ports/user-account.repository.js';

import type {
  LoginPolicy,
} from '../application/usecases/login.use-case.js';

import type {
  JwtAccessTokenConfig,
} from '../infrastructure/security/jwt-access-token-issuer.js';

export interface IdentityAuthConfig {
  jwt: JwtAccessTokenConfig;

  publicKeyPem: string;

  passwordLoginPolicy: PasswordLoginPolicy;
  loginPolicy: LoginPolicy;
}

function requiredEnv(name: string): string {
  const value = process.env[name]?.trim();

  if (!value) {
    throw new Error(`Thiếu biến môi trường: ${name}`);
  }

  return value;
}

function positiveIntegerEnv(name: string): number {
  const value = Number(requiredEnv(name));

  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`${name} phải là số nguyên dương`);
  }

  return value;
}

export function loadIdentityAuthConfig(
  serviceDirectory = process.cwd(),
): IdentityAuthConfig {
  loadEnv({
    path: resolve(serviceDirectory, '.env'),
    quiet: true,
  });

  const privateKeyPath = resolve(
    serviceDirectory,
    requiredEnv('JWT_PRIVATE_KEY_PATH'),
  );

  const publicKeyPath = resolve(
    serviceDirectory,
    requiredEnv('JWT_PUBLIC_KEY_PATH'),
  );

  return {
    jwt: {
      privateKeyPem: readFileSync(privateKeyPath, 'utf8'),

      keyId: requiredEnv('JWT_KEY_ID'),
      issuer: requiredEnv('JWT_ISSUER'),
      audience: requiredEnv('JWT_AUDIENCE'),

      expiresInSeconds: positiveIntegerEnv(
        'ACCESS_TOKEN_TTL_SECONDS',
      ),
    },

    publicKeyPem: readFileSync(publicKeyPath, 'utf8'),

    passwordLoginPolicy: {
      maxFailedAttempts: positiveIntegerEnv(
        'LOGIN_MAX_FAILED_ATTEMPTS',
      ),

      lockDurationMs:
        positiveIntegerEnv('LOGIN_LOCK_DURATION_SECONDS') * 1000,
    },

    loginPolicy: {
      refreshTokenTtlSeconds: positiveIntegerEnv(
        'REFRESH_TOKEN_TTL_SECONDS',
      ),
    },
  };
}