import type { Request, RequestHandler } from 'express';
import type { AuthenticateAccount } from '../../../application/usecases/authenticate-access-token.use-case.js';

export interface AuthenticationLocals {
  authenticatedAccount?: AuthenticateAccount;
}

// res.locals chỉ sống trong một request; không phải session dùng chung.
export type AuthenticatedRequestHandler = RequestHandler<
  Request['params'],
  unknown,
  unknown,
  Request['query'],
  AuthenticationLocals
>;
