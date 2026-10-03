import type { Express } from 'express';

import {
  createIdentityContainer,
} from './container.js';

import {
  createAuthRouter,
} from '../presentation/http/routes/auth.routes.js';
import { createPhoneVerificationRequestLimiter } from '../infrastructure/security/mongo-phone-verification-request-limiter.js';

export async function registerAuthRoutes(app: Express): Promise<void> {
  // Hàm này cũng nạp cấu hình .env qua auth-config.
  const container = createIdentityContainer();

  const cookieSetting = process.env.AUTH_COOKIE_SECURE;

  if (cookieSetting !== 'true' && cookieSetting !== 'false') {
    throw new Error('AUTH_COOKIE_SECURE phải là true hoặc false');
  }

  const secureCookies = cookieSetting === 'true';

  if (
    process.env.NODE_ENV === 'production' &&
    !secureCookies
  ) {
    throw new Error('Môi trường production phải dùng cookie Secure');
  }

  const allowedOrigins = (
    process.env.AUTH_ALLOWED_ORIGINS ?? ''
  )
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
const phoneVerificationLimiter =
  await createPhoneVerificationRequestLimiter();
  app.use(
  '/auth',
  createAuthRouter(container, {
    secureCookies,
    allowedOrigins,
    phoneVerificationLimiter,
  }),
);
}