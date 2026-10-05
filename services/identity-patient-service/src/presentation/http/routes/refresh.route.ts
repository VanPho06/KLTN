import { json, type Router } from 'express';
import cookieParser from 'cookie-parser';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import type { RefreshAccessTokenUseCase } from '../../../application/usecases/refresh-access-token.use-case.js';
import { RefreshController } from '../controllers/refresh.controller.js';

const refreshRequestSchema = z.strictObject({});

export function registerRefreshRoute(
  router: Router,
  useCase: RefreshAccessTokenUseCase,
  options: { secureCookies: boolean; allowedOrigins: readonly string[] },
): void {
  const allowedOrigins = new Set(options.allowedOrigins);
  if (allowedOrigins.size === 0) {
    throw new Error('Phải cấu hình allowedOrigins cho refresh');
  }
  for (const origin of allowedOrigins) {
    const url = new URL(origin);
    if (url.origin !== origin || !['https:', 'http:'].includes(url.protocol)) {
      throw new Error('Origin của refresh không hợp lệ');
    }
  }

  const controller = new RefreshController(useCase, options.secureCookies);

  const limiter = rateLimit({
    windowMs: 60_000,
    limit: 60,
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
    '/refresh',
    (req, res, next) => {
      res.set('Cache-Control', 'no-store');
      const origin = req.get('origin');
      if (
        (origin && !allowedOrigins.has(origin)) ||
        (!origin && req.get('sec-fetch-site') === 'cross-site')
      ) {
        res.status(403).json({
          error: { code: 'ORIGIN_NOT_ALLOWED', message: 'Nguồn gửi yêu cầu không được phép' },
        });
        return;
      }
      // Postman có thể không gửi Origin. Request trình duyệt cross-site bị chặn.
      next();
    },
    limiter,
    (req, res, next) => {
      if (!req.is('application/json')) {
        res.status(415).json({
          error: { code: 'UNSUPPORTED_MEDIA_TYPE', message: 'Yêu cầu phải sử dụng application/json' },
        });
        return;
      }
      next();
    },
    json({ limit: '1kb', inflate: false }),
    (req, res, next) => {
      if (!refreshRequestSchema.safeParse(req.body).success) {
        res.status(400).json({
          error: { code: 'VALIDATION_ERROR', message: 'Body refresh phải là object rỗng {}' },
        });
        return;
      }
      next();
    },
    cookieParser(),
    controller.refresh,
  );
}
