import type { RequestHandler } from 'express';
import { InvalidRefreshSessionError } from '../../../application/errors/invalid-refresh-session.error.js';
import type { RefreshAccessTokenUseCase } from '../../../application/usecases/refresh-access-token.use-case.js';

export class RefreshController {
  constructor(
    private readonly refreshAccessToken: RefreshAccessTokenUseCase,
    private readonly secureCookies: boolean,
  ) {}

  readonly refresh: RequestHandler = async (req, res, next) => {
    const cookieName = this.secureCookies ? '__Host-shms_rt' : 'shms_rt';
    const cookies: unknown = req.cookies;
    const rawToken: unknown =
      typeof cookies === 'object' && cookies !== null &&
      Object.hasOwn(cookies, cookieName)
        ? (cookies as Record<string, unknown>)[cookieName]
        : undefined;

    try {
      const result = await this.refreshAccessToken.execute(rawToken);

      res.set('Cache-Control', 'no-store');
      res.cookie(cookieName, result.refreshToken, {
        httpOnly: true,
        secure: this.secureCookies,
        sameSite: 'lax',
        path: '/',
        expires: result.refreshTokenExpiresAt,
      });

      // Cùng cấu trúc JSON login trong bản source ngày 27/09.
      // Không trả refreshToken trong JSON.
      res.status(200).json({
        account: result.account,
        accessToken: result.accessToken,
        tokenType: result.tokenType,
        expiresIn: result.expiresIn,
      });
    } catch (error: unknown) {
      if (error instanceof InvalidRefreshSessionError) {
        // Không clearCookie tại đây: một request refresh song song có thể
        // vừa thành công; response 401 cũ không được xóa cookie mới.
        res.status(401).json({
          error: {
            code: 'INVALID_REFRESH_SESSION',
            message: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn',
          },
        });
        return;
      }
      next(error);
    }
  };
}
