import type { Request, RequestHandler } from 'express';
import { ClinicalError } from '../../application/errors/clinical.error.js';

export function bearer(req: Request): string {
  const token = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i.exec(req.get('authorization') ?? '')?.[1];
  if (!token || token.length > 8192) throw new ClinicalError('AUTHENTICATION_REQUIRED', 'Cần access token');
  return token;
}

export const requireJson: RequestHandler = (req, res, next) => {
  bearer(req);
  if (!req.is('application/json')) {
    res.status(415).json({ error: { code: 'UNSUPPORTED_MEDIA_TYPE', message: 'Yêu cầu application/json' } });
    return;
  }
  if (req.body !== undefined || req.readableEnded) {
    res.status(500).json({ error: { code: 'HTTP_CONFIGURATION_ERROR', message: 'Mount clinical router trước JSON parser toàn app' } });
    return;
  }
  next();
};
