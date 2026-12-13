import type { Express } from 'express';
import {createPatientSelfServiceModule} from './create-patient-self-service-module.js';
import {createDisplayReferencesRouter} from '../presentation/http/routes/display-references.routes.js';

import {
  createIdentityContainer,
} from './container.js';

import {
  createAuthRouter,
} from '../presentation/http/routes/auth.routes.js';
import { createPhoneVerificationRequestLimiter } from '../infrastructure/security/mongo-phone-verification-request-limiter.js';
import { createStaffActivationModule } from './create-staff-activation-module.js';
import { createStaffAccountReadModule } from './create-staff-acount-read-module.js';
import { createS2CatalogAuthorizationRouter } from '../presentation/http/routes/s2-catalog-authorization.routes.js';
import { createPatientPortalDirectoryModule } from './create-patient-portal-directory-module.js';
import { createS2SchedulingModule } from './create-s2-scheduling-module.js';
import { registerS3ClinicalRoutes } from './register-s3-clinical-routes.js';
import { createS6BillingAuthorizationRouter } from '../presentation/http/routes/s6-billing-authorization.routes.js';
import { createS4StaffVerificationRouter } from '../presentation/http/routes/s4-staff-verification.routes.js';
import {
  AuthorizeS2CatalogUseCase
} from '../application/usecases/authorize-s2-catalog.use-case.js';

import {
  VerifyDiagnosticStaffUseCase
} from '../application/usecases/verify-diagnostic-staff.use-case.js';

import {
  MongoDiagnosticStaffDirectory
} from '../infrastructure/database/mongoose/repositories/mongo-diagnostic-staff-directory.js';
import { S4_PERMISSIONS, S5_PERMISSION_CODES } from '../domain/authorization/permission-registry.js';
export async function registerAuthRoutes(app: Express): Promise<void> {
  // Hàm này cũng nạp cấu hình .env qua auth-config.
  const container = createIdentityContainer();
  const s4Dependencies = {
    authenticateAccessTokenUseCase:
      container.authenticateAccessTokenUseCase,

    resolveStaffFacilityScopeUseCase:
      container.resolveStaffFacilityScopeUseCase,

    requireStaffPermissionUseCase:
      container.requireStaffPermissionUseCase,
  };

  const s4Key = process.env.IAM_S4_SHARED_KEY ?? '';
  // Optional during legacy regression; enabled only by explicit S5 key.
  const s5Key = process.env.IAM_S5_SHARED_KEY?.trim();
  if (s5Key) {
    if ([process.env.IAM_S2_SHARED_KEY,process.env.IAM_S3_SHARED_KEY,s4Key,process.env.IAM_S6_SHARED_KEY].some(k=>k?.toLowerCase()===s5Key.toLowerCase())) throw new Error('IAM_S5_SHARED_KEY must be distinct');
    app.use('/internal/s5/pharmacy', createS2CatalogAuthorizationRouter(s4Dependencies,s5Key,S5_PERMISSION_CODES));
    app.use('/internal/s5/display-references',createDisplayReferencesRouter(s4Dependencies,s5Key,'S5'));
  }

  app.use(
    '/internal/s4/catalog',
    createS2CatalogAuthorizationRouter(
      s4Dependencies,
      s4Key,
      S4_PERMISSIONS
    )
  );

  app.use('/internal/s4/display-references',createDisplayReferencesRouter(s4Dependencies,s4Key,'S4'));

  const verifyDiagnosticStaff =
    new VerifyDiagnosticStaffUseCase(
      new AuthorizeS2CatalogUseCase(s4Dependencies),
      new MongoDiagnosticStaffDirectory()
    );

  app.use(
    '/internal/s4/staff',
    createS4StaffVerificationRouter(
      verifyDiagnosticStaff,
      s4Key
    )
  );
  app.use('/internal/s6/display-references',createDisplayReferencesRouter(s4Dependencies,process.env.IAM_S6_SHARED_KEY ?? '','S6'));
  app.use('/internal/s6/billing', createS6BillingAuthorizationRouter({
    authenticateAccessTokenUseCase: container.authenticateAccessTokenUseCase,
    resolveStaffFacilityScopeUseCase: container.resolveStaffFacilityScopeUseCase,
    requireStaffPermissionUseCase: container.requireStaffPermissionUseCase,
  }, process.env.IAM_S6_SHARED_KEY ?? ''));
  app.use('/internal/s2/patient-portal', createPatientPortalDirectoryModule(container.authenticateAccessTokenUseCase, process.env.IAM_S2_SHARED_KEY ?? ''));
  // Medical history is read-only; independent keys, no caller-supplied patient scope.
  const historyKeys = ['S3','S4','S6'].map(service=>({service,key:process.env[`PATIENT_HISTORY_${service}_KEY`]?.trim()}));
  const configured = historyKeys.flatMap(x=>x.key?[x.key.toLowerCase()]:[]);
  const existing = [process.env.IAM_S2_SHARED_KEY,process.env.IAM_S3_SHARED_KEY,process.env.IAM_S4_SHARED_KEY,process.env.IAM_S5_SHARED_KEY,process.env.IAM_S6_SHARED_KEY].flatMap(k=>k?[k.toLowerCase()]:[]);
  if (configured.some(k=>! /^[a-f0-9]{64}$/.test(k)||existing.includes(k))||new Set(configured).size!==configured.length) throw Error('PATIENT_HISTORY_KEYS_INVALID');
  for (const {service,key} of historyKeys) if(key) app.use(`/internal/${service.toLowerCase()}/patient-history`,createPatientPortalDirectoryModule(container.authenticateAccessTokenUseCase,key,true));
  const nursingDashboardKey=process.env.NURSING_DASHBOARD_KEY?.trim();
  if(nursingDashboardKey){
    const k=nursingDashboardKey.toLowerCase();if(!/^[a-f0-9]{64}$/.test(k)||existing.includes(k)||configured.includes(k))throw Error('NURSING_DASHBOARD_KEY_INVALID');
    app.use('/internal/s3/nursing-dashboard',createS2CatalogAuthorizationRouter(s4Dependencies,nursingDashboardKey,['cln.nursing.read']));
  }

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

  registerS3ClinicalRoutes(app, {
    authenticateAccessTokenUseCase:
      container.authenticateAccessTokenUseCase,

    resolveStaffFacilityScopeUseCase:
      container.resolveStaffFacilityScopeUseCase,

    requireStaffPermissionUseCase:
      container.requireStaffPermissionUseCase,
  });
  app.use(
    '/internal/s2/catalog',
    createS2CatalogAuthorizationRouter(
      {
        authenticateAccessTokenUseCase: container.authenticateAccessTokenUseCase,
        resolveStaffFacilityScopeUseCase: container.resolveStaffFacilityScopeUseCase,
        requireStaffPermissionUseCase: container.requireStaffPermissionUseCase,
      },
      process.env.IAM_S2_SHARED_KEY ?? '',
    ),
  );
  const schedulingModule = createS2SchedulingModule(
    {
      authenticateAccessTokenUseCase:
        container.authenticateAccessTokenUseCase,

      resolveStaffFacilityScopeUseCase:
        container.resolveStaffFacilityScopeUseCase,

      requireStaffPermissionUseCase:
        container.requireStaffPermissionUseCase,
    },
    process.env.IAM_S2_SHARED_KEY ?? ''
  );

  app.use(
    '/internal/s2/scheduling',
    schedulingModule.router
  );
  const phoneVerificationLimiter = await createPhoneVerificationRequestLimiter();
  const staffActivation = await createStaffActivationModule(container.staffActivationDependencies,);
  const staffAccountRead = createStaffAccountReadModule({
    resolveStaffFacilityScopeUseCase: container.resolveStaffFacilityScopeUseCase,
    requireStaffPermissionUseCase: container.requireStaffPermissionUseCase,
  });
  app.use('/auth', createAuthRouter(container, { secureCookies, allowedOrigins, phoneVerificationLimiter, staffActivation, staffAccountRead, patientSelfService:createPatientSelfServiceModule() }),
  );

}