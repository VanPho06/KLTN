import { registerBookingPatientSearchRoute } from './register-booking-patient-search.route.js';
import { registerBookingPatientRegistrationRoutes } from './booking-patient-registration.routes.js';
import { registerPatientProfileRoutes } from './patient-profile.routes.js';
import {registerPatientSelfServiceRoutes} from './patient-self-service.routes.js';
import type {PatientSelfServiceUseCases} from '../../../application/usecases/patient-self-service.use-cases.js';
import { registerStaffPasswordRoutes } from './staff-password.routes.js';
import { registerStaffAccountLockRoutes } from './staff-account-lock.routes.js';
import type { VerifyCredentialsUseCase } from '../../../application/usecases/verify-credentials.use-case.js';
import type { GetMyPermissionsUseCase } from '../../../application/usecases/get-my-permissions.use-case.js';
import { PermissionDeniedError } from '../../../application/errors/permission-denied.error.js';
import { RequestHandler, Router, json } from 'express';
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
import { LogoutUseCase } from '../../../application/usecases/logout.use-case.js';
import { LogoutController } from '../controllers/logout.controller.js';
import cookieParser from 'cookie-parser';
import { AuthenticateAccessTokenUseCase } from '../../../application/usecases/authenticate-access-token.use-case.js';
import { createAuthenticateMiddleware } from '../middlewares/authenticate.middleware.js';
import { registerRoleCatalogRoute, RoleCatalogRouteUseCases } from './register-role-catalog.route.js';
import { authorizationErrorHandler } from '../middlewares/authorization-error.middleware.js';
import {
  registerCreateStaffAccountRoute,
  type CreateStaffAccountRouteUseCases,
} from './register-create-staff-account.route.js';
import {
  createStaffActivationRouter,
  type StaffActivationHttpDependencies,
} from './staff-activation.routes.js';
import {
  registerStaffAccountReadRoutes,
  type StaffAccountReadRouteUseCases,
} from './register-staff-account-read.routes.js';
export interface AuthRouterOptions {
  secureCookies: boolean;
  allowedOrigins: readonly string[];
  phoneVerificationLimiter: PhoneVerificationRequestLimiter;
  staffActivation: StaffActivationHttpDependencies;
  staffAccountRead: StaffAccountReadRouteUseCases;
  patientSelfService?:PatientSelfServiceUseCases;
}
export interface AuthUseCases extends RoleCatalogRouteUseCases, CreateStaffAccountRouteUseCases {
  loginUseCase: LoginUseCase;
  registerPatientAccountUseCase:
  RegisterPatientAccountUseCase;
  requestPhoneVerificationUseCase: RequestPhoneVerificationUseCase;
  verifyPhoneUseCase: VerifyPhoneUseCase;
  refreshAccessTokenUseCase: RefreshAccessTokenUseCase;
  logoutUseCase: LogoutUseCase;
  authenticateAccessTokenUseCase: AuthenticateAccessTokenUseCase;
  getMyPermissionsUseCase: GetMyPermissionsUseCase;
  verifyCredentialsUseCase?: VerifyCredentialsUseCase;
}
export function createAuthRouter(
  authUseCases: AuthUseCases,
  options: AuthRouterOptions,
) {
  const router = Router();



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
    const crossSiteWithoutOrigin = !origin && req.get('sec-fetch-site') === 'cross-site';

    if ((origin && !allowedOrigins.has(origin)) || crossSiteWithoutOrigin) {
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
  const appjsonReq: RequestHandler = (req, res, next) => {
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
  }
  
  const authenticateMiddleware = createAuthenticateMiddleware(authUseCases.authenticateAccessTokenUseCase);
  registerCreateStaffAccountRoute(
    router,
    authenticateMiddleware,
    authUseCases,
    {
      allowedOrigins: options.allowedOrigins,
      limiter: LimiterReq,
    },
  );
  registerStaffAccountReadRoutes(
    router,
    authenticateMiddleware,
    options.staffAccountRead,
  );
  //router.post('/refresh', controller.refreshAccessToken);
  registerRefreshRoute(router, authUseCases.refreshAccessTokenUseCase, {
    secureCookies: options.secureCookies,
    allowedOrigins: options.allowedOrigins,
  });
  registerRoleCatalogRoute(router, authenticateMiddleware, authUseCases);
  registerStaffAccountLockRoutes(router, authenticateMiddleware, authUseCases);
  if(authUseCases.verifyCredentialsUseCase) registerStaffPasswordRoutes(router, authenticateMiddleware, authUseCases, authUseCases.verifyCredentialsUseCase);
  registerBookingPatientSearchRoute(router, authenticateMiddleware, authUseCases);
  registerBookingPatientRegistrationRoutes(router, authenticateMiddleware, authUseCases);
  registerPatientProfileRoutes(router, authenticateMiddleware, authUseCases);
  if(options.patientSelfService)registerPatientSelfServiceRoutes(router,authenticateMiddleware,authUseCases,options.patientSelfService,options.phoneVerificationLimiter);
  const controller = new AuthController(
    authUseCases.loginUseCase,
    options.secureCookies,
    authUseCases.registerPatientAccountUseCase,
  );
  router.get('/me', authenticateMiddleware, controller.me);
  router.get('/me/permissions', authenticateMiddleware, async (_req, res, next) => {
    try {
      const account = res.locals.authenticatedAccount;
      if (!account || account.accountType !== 'STAFF' || !account.staffId) {
        throw new PermissionDeniedError();
      }
      const data = await authUseCases.getMyPermissionsUseCase.execute(account.accountId, account.staffId);
      res.status(200).json({ data });
    } catch (error) { next(error); }
  });

  router.post('/login',LimiterReq,appjsonReq,json({limit: '8kb',inflate: false,
    }),

    controller.login,
  );
  router.post(
    '/register',

    LimiterReq,

    appjsonReq,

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
    appjsonReq,json({limit: '8kb',inflate: false,}),phoneVerificationController.request,
  );
  router.post('/phone-verification/verify',
    async (req, _res, next) => {
      try {
        const ip =req.ip ?? req.socket.remoteAddress ?? 'unknown';
        await options.phoneVerificationLimiter.consumeIp(ipKeyGenerator(ip),);
        next();
      } catch (error: unknown) {
        next(error);
      }
    },
    appjsonReq,json({limit: '8kb',inflate: false,}),phoneVerificationController.verify,
  );
  const logoutController = new LogoutController(authUseCases.logoutUseCase, options.secureCookies);
  router.post('/logout',LimiterReq,appjsonReq,json({limit: '1kb',inflate: false,}),cookieParser(),logoutController.logout,)

  router.use('/staff-activation',createStaffActivationRouter(options.staffActivation) )
  router.use(authorizationErrorHandler);
  router.use(authErrorHandler);
  return router;
 
}