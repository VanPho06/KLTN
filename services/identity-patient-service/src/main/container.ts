import { GetMyPermissionsUseCase } from '../application/usecases/get-my-permissions.use-case.js';
import {
  VerifyCredentialsUseCase,
} from '../application/usecases/verify-credentials.use-case.js';

import {
  LoginUseCase,
} from '../application/usecases/login.use-case.js';

import {
  MongoUserAccountRepository,
} from '../infrastructure/database/mongoose/repositories/mongo-user-account.repository.js';

import {
  MongoRefreshSessionRepository,
} from '../infrastructure/database/mongoose/repositories/mongo-refresh-session.repository.js';

import {
  BcryptPasswordVerifier,
} from '../infrastructure/security/bcrypt-password-verifier.js';

import {
  JwtAccessTokenIssuer,
} from '../infrastructure/security/jwt-access-token-issuer.js';

import {
  CryptoRefreshTokenGenerator,
} from '../infrastructure/security/crypto-refresh-token-generator.js';

import {
  loadIdentityAuthConfig,
} from './auth-config.js';

import type {
  IdentityAuthConfig,
} from './auth-config.js';
import { createStaffActivationModule, type StaffActivationDependencies } from './create-staff-activation-module.js';
import { BcryptPasswordHasher } from '../infrastructure/security/bcrypt-password-hasher.js';
import { RegisterPatientAccountUseCase } from '../application/usecases/register-patient-account.use-case.js';
import { MongoOtpChallengeRepository } from '../infrastructure/database/mongoose/repositories/mongo-otp-challenge.repository.js';
import { CryptoOtpGenerator } from '../infrastructure/security/crypto-otp-generator.js';
import { HmacOtpProtector } from '../infrastructure/security/hmac-otp-protector.js';
import { EsmsPhoneVerificationSender } from '../infrastructure/messaging/esms-phone-verification-sender.js';
import { RequestPhoneVerificationUseCase } from '../application/usecases/request-phone-verification.use-case.js';
import { MongoPhoneVerificationRepository } from '../infrastructure/database/mongoose/repositories/mongo-phone-verification.repository.js';
import { VerifyPhoneUseCase } from '../application/usecases/verify-phone.use-case.js';
import { RefreshAccessTokenUseCase } from '../application/usecases/refresh-access-token.use-case.js';
import { MongoRefreshSessionRotationRepository } from '../infrastructure/database/mongoose/repositories/mongo-refresh-session-rotation.repository.js';
import { MongoRefreshSessionRevocationRepository } from '../infrastructure/database/mongoose/repositories/mongo-refresh-session-revocation.repository.js';
import { LogoutUseCase } from '../application/usecases/logout.use-case.js';
import { AuthenticateAccessTokenUseCase } from '../application/usecases/authenticate-access-token.use-case.js';
import { MongoCurrentAccountRepository } from '../infrastructure/database/mongoose/repositories/mongo-current-account.repository.js';
import { JoseAccessTokenVerifier } from '../infrastructure/security/jose-access-token-verifier.js';
import { MongoStaffAuthorizationRepository } from '../infrastructure/database/mongoose/repositories/mongo-staff-authorization.repository.js';
import { RequireStaffPermissionUseCase } from '../application/usecases/require-staff-permission.use-case.js';
import { MongoRoleCatalogRepository } from '../infrastructure/database/mongoose/repositories/mongo-role-catalog.repository.js';
import { ResolveStaffFacilityScopeUseCase } from '../application/usecases/resolve-staff-facility-scope.use-case.js';
import { ListRoleCatalogUseCase } from '../application/usecases/list-role-catalog.use-case.js';
import { CreateStaffAccountUseCase } from '../application/usecases/create-staff-account.use-case.js';
import { MongoStaffAccountRepository } from '../infrastructure/database/mongoose/repositories/mongo-staff-account.repository.js';
import { createStaffAccountModule } from './create-staff-account-module.js';

export function createIdentityContainer(
  config: IdentityAuthConfig = loadIdentityAuthConfig(),
) {
  const accounts = new MongoUserAccountRepository();

  const passwords = new BcryptPasswordVerifier();

  const passwordHasher = new BcryptPasswordHasher();

  const sessions = new MongoRefreshSessionRepository();

  const accessTokens = new JwtAccessTokenIssuer(config.jwt);

  const refreshTokens = new CryptoRefreshTokenGenerator();
  const rotatingSessions = new MongoRefreshSessionRotationRepository();
  const otpChallenges = new MongoOtpChallengeRepository();
  const phoneVerifications = new MongoPhoneVerificationRepository();
  const otpGenerator = new CryptoOtpGenerator();
  const RefreshSessionRevocation = new MongoRefreshSessionRevocationRepository();
  const currentAccountRepository = new MongoCurrentAccountRepository();
  const staffAuthorization = new MongoStaffAuthorizationRepository();
  const roleCatalog = new MongoRoleCatalogRepository();
  const staffAccountRepository = new MongoStaffAccountRepository()
  const accessTokenVerifier = new JoseAccessTokenVerifier({
    publicKeyPem: config.publicKeyPem,
    keyId: config.jwt.keyId,
    issuer: config.jwt.issuer,
    audience: config.jwt.audience,
  });
  const otpProtector = new HmacOtpProtector(
    process.env.OTP_HASH_SECRET ?? '',
  );
  const verifyCredentialsUseCase = new VerifyCredentialsUseCase(
    accounts,
    passwords,
    config.passwordLoginPolicy,
  );

  const loginUseCase = new LoginUseCase(
    verifyCredentialsUseCase,
    accessTokens,
    refreshTokens,
    sessions,
    config.loginPolicy,
  );
  const registerPatientAccountUseCase = new RegisterPatientAccountUseCase(
    accounts,
    passwordHasher,
  )
  const phoneVerificationSender =
    new EsmsPhoneVerificationSender({
      apiKey: process.env.ESMS_API_KEY ?? '',
      secretKey: process.env.ESMS_SECRET_KEY ?? '',
      brandname: process.env.ESMS_BRANDNAME ?? '',
      messageTemplate: process.env.ESMS_MESSAGE_TEMPLATE ?? '',
      isUnicode: process.env.ESMS_IS_UNICODE ?? '0',
      sandbox: process.env.ESMS_SANDBOX==='0'?'0':'1',
    });

  const requestPhoneVerificationUseCase =
    new RequestPhoneVerificationUseCase(
      accounts,
      otpChallenges,
      otpGenerator,
      otpProtector,
      phoneVerificationSender,
    );
  const verifyPhoneUseCase = new VerifyPhoneUseCase(
    otpChallenges,
    otpProtector,
    phoneVerifications,
  );
  const refreshAccessTokenUseCase = new RefreshAccessTokenUseCase(
    rotatingSessions,
    refreshTokens,
    accessTokens,
  );
  const logoutUseCase = new LogoutUseCase(RefreshSessionRevocation, refreshTokens);
  const authenticateAccessTokenUseCase = new AuthenticateAccessTokenUseCase(accessTokenVerifier, currentAccountRepository)
  const requireStaffPermissionUseCase = new RequireStaffPermissionUseCase(staffAuthorization)
  const resolveStaffFacilityScopeUseCase = new ResolveStaffFacilityScopeUseCase(staffAuthorization);
  const getMyPermissionsUseCase = new GetMyPermissionsUseCase(staffAuthorization);
  const listRoleCatalogUseCase = new ListRoleCatalogUseCase(roleCatalog);
  const staffAccountModule = createStaffAccountModule({
    passwordHasher,
    staffAuthorization,
    requireStaffPermissionUseCase,
  });
  const staffActivationDependencies = {
    passwordHasher: passwordHasher,
    codeHasher: otpProtector,
    sender: phoneVerificationSender,
  } satisfies StaffActivationDependencies;
  // Chỉ minh họa cách tổ chức.
  // Cần xem chữ ký createStaffActivationModule thực tế.

  const staffActivationModule =
    createStaffActivationModule(
      staffActivationDependencies,
    );
  return {
    verifyCredentialsUseCase,
    loginUseCase,
    registerPatientAccountUseCase,
    phoneVerificationSender,
    requestPhoneVerificationUseCase,
    verifyPhoneUseCase,
    refreshAccessTokenUseCase,
    logoutUseCase,
    authenticateAccessTokenUseCase,
    requireStaffPermissionUseCase,
    resolveStaffFacilityScopeUseCase,
    getMyPermissionsUseCase,
    listRoleCatalogUseCase,
    ...staffAccountModule,
    staffActivationDependencies,
    ...staffActivationModule
  };

}