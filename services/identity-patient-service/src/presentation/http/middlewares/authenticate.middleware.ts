import { AccessAuthenticationError } from '../../../application/errors/access-authentication.error.js';
import type { AuthenticateAccessTokenUseCase } from '../../../application/usecases/authenticate-access-token.use-case.js';
import type { AuthenticatedRequestHandler } from '../types/authenticated-request-handler.js';

export function createAuthenticateMiddleware(
  authenticateAccessToken: AuthenticateAccessTokenUseCase,
): AuthenticatedRequestHandler {
  return async (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    res.vary('Authorization');

    try {
      // Không chấp nhận nhiều Authorization trong cùng request.
      let authorizationCount = 0;
      for (let index = 0; index < req.rawHeaders.length; index += 2) {
        if (req.rawHeaders[index]?.toLowerCase() === 'authorization') {
          authorizationCount += 1;
        }
      }
      if (authorizationCount > 1) {
        throw new AccessAuthenticationError('INVALID_ACCESS_TOKEN');
      }

      const authorization = req.get('authorization');
      if (!authorization) {
        throw new AccessAuthenticationError('AUTHENTICATION_REQUIRED');
      }

      const match = /^Bearer +([^\s,]+)$/i.exec(authorization);
      if (!match) {
        throw new AccessAuthenticationError('INVALID_ACCESS_TOKEN');
      }

      res.locals.authenticatedAccount =
        await authenticateAccessToken.execute(match[1]);
    } catch (error: unknown) {
      if (error instanceof AccessAuthenticationError) {
        res.set(
          'WWW-Authenticate',
          error.code === 'AUTHENTICATION_REQUIRED'
            ? 'Bearer realm="shms"'
            : 'Bearer realm="shms", error="invalid_token"',
        );
        res.status(401).json({
          error: { code: error.code, message: error.message },
        });
        return;
      }
      next(error);
      return;
    }

    // Chỉ tới controller sau khi xác minh JWT và tài khoản thành công.
    next();
  };
}
