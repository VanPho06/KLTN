import { Router, json } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';

import type {
  LoginUseCase,
} from '../../../application/usecases/login.use-case.js';
import type { RegisterPatientAccountUseCase } from
  '../../../application/usecases/register-patient-account.use-case.js';
import {
  AuthController,
} from '../controllers/auth.controller.js';

import {
  authErrorHandler,
} from '../middlewares/auth-error.middleware.js';
import { RequestPhoneVerificationUseCase } from '../../../application/usecases/request-phone-verification.use-case.js';
import { PhoneVerificationRequestLimiter } from '../../../application/ports/phone-verification-request-limiter.js';
import { PhoneVerificationController } from '../controllers/phone-verification.controller.js';
import { VerifyPhoneUseCase } from '../../../application/usecases/verify-phone.use-case.js';
import type { RefreshAccessTokenUseCase } from '../../../application/usecases/refresh-access-token.use-case.js';
import { registerRefreshRoute } from './refresh.route.js';

export interface AuthRouterOptions {
  secureCookies: boolean;
  allowedOrigins: readonly string[];
  phoneVerificationLimiter: PhoneVerificationRequestLimiter;
}
export interface AuthUseCases {
  loginUseCase: LoginUseCase;

  registerPatientAccountUseCase:
  RegisterPatientAccountUseCase;
  requestPhoneVerificationUseCase: RequestPhoneVerificationUseCase;
  verifyPhoneUseCase: VerifyPhoneUseCase;
  refreshAccessTokenUseCase: RefreshAccessTokenUseCase;
}
export function createAuthRouter(
  authUseCases: AuthUseCases,
  options: AuthRouterOptions,
) {
  const router = Router();

  const controller = new AuthController(
    authUseCases.loginUseCase,
    options.secureCookies,
    authUseCases.registerPatientAccountUseCase,
  );

  const allowedOrigins = new Set(options.allowedOrigins);

  if (allowedOrigins.size === 0) {
    throw new Error('Phải cấu hình AUTH_ALLOWED_ORIGINS');
  }

  for (const origin of allowedOrigins) {
    const url = new URL(origin);

    if (
      url.origin !== origin ||
      !['http:', 'https:'].includes(url.protocol)
    ) {
      throw new Error('AUTH_ALLOWED_ORIGINS chứa origin không hợp lệ');
    }
  }

  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');

    const origin = req.get('origin');

    const crossSiteWithoutOrigin =
      !origin &&
      req.get('sec-fetch-site') === 'cross-site';

    if (
      (origin && !allowedOrigins.has(origin)) ||
      crossSiteWithoutOrigin
    ) {
      res.status(403).json({
        error: {
          code: 'ORIGIN_NOT_ALLOWED',
          message: 'Nguồn gửi yêu cầu không được phép',
        },
      });

      return;
    }

    next();
  });

  const LimiterReq = rateLimit({
    windowMs: 60_000,
    limit: 10,
    standardHeaders: 'draft-8',
    legacyHeaders: false,

    message: {
      error: {
        code: 'TOO_MANY_REQUESTS',
        message: 'Bạn gửi quá nhiều yêu cầu. Vui lòng thử lại sau.',
      },
    },
  });

  router.post(
    '/login',

    LimiterReq,

    (req, res, next) => {
      if (!req.is('application/json')) {
        res.status(415).json({
          error: {
            code: 'UNSUPPORTED_MEDIA_TYPE',
            message: 'Yêu cầu phải sử dụng application/json',
          },
        });

        return;
      }

      next();
    },

    json({
      limit: '8kb',
      inflate: false,
    }),

    controller.login,
  );
  router.post(
    '/register',

    LimiterReq,

    (req, res, next) => {
      if (!req.is('application/json')) {
        res.status(415).json({
          error: {
            code: 'UNSUPPORTED_MEDIA_TYPE',
            message: 'Yêu cầu phải sử dụng application/json',
          },
        });

        return;
      }

      next();
    },

    json({
      limit: '8kb',
      inflate: false,
    }),

    controller.registerPatientAccount,
  );
  const phoneVerificationController =
    new PhoneVerificationController(
      authUseCases.requestPhoneVerificationUseCase,
      options.phoneVerificationLimiter,
      authUseCases.verifyPhoneUseCase,
    );
  router.post(
    '/phone-verification/request',

    async (req, _res, next) => {
      try {
        const ip =
          req.ip ??
          req.socket.remoteAddress ??
          'unknown';

        await options.phoneVerificationLimiter.consumeIp(
          ipKeyGenerator(ip),
        );

        next();
      } catch (error: unknown) {
        next(error);
      }
    },

    (req, res, next) => {
      if (!req.is('application/json')) {
        res.status(415).json({
          error: {
            code: 'UNSUPPORTED_MEDIA_TYPE',
            message: 'Yêu cầu phải sử dụng application/json',
          },
        });

        return;
      }

      next();
    },

    json({
      limit: '8kb',
      inflate: false,
    }),

    phoneVerificationController.request,
  );
  router.post(
    '/phone-verification/verify',

    async (req, _res, next) => {
      try {
        const ip =
          req.ip ??
          req.socket.remoteAddress ??
          'unknown';

        await options.phoneVerificationLimiter.consumeIp(
          ipKeyGenerator(ip),
        );

        next();
      } catch (error: unknown) {
        next(error);
      }
    },

    (req, res, next) => {
      if (!req.is('application/json')) {
        res.status(415).json({
          error: {
            code: 'UNSUPPORTED_MEDIA_TYPE',
            message: 'Yêu cầu phải sử dụng application/json',
          },
        });

        return;
      }

      next();
    },

    json({
      limit: '8kb',
      inflate: false,
    }),

    phoneVerificationController.verify,
  );
  registerRefreshRoute(router, authUseCases.refreshAccessTokenUseCase, {
    secureCookies: options.secureCookies,
    allowedOrigins: options.allowedOrigins,
  });
  router.use(authErrorHandler);

  return router;

}