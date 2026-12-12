import { randomUUID } from 'node:crypto';
import { ServerResponse } from 'node:http';

import express, {
  type Request,
  type Response,
} from 'express';

import cors from 'cors';
import { createProxyMiddleware } from 'http-proxy-middleware';

import { env } from './config/env.js';

export function createApp() {
  const app = express();

  app.disable('x-powered-by');

  // Gateway hiện nhận request trực tiếp từ trình duyệt.
  app.set('trust proxy', false);

  // Tạo mã để liên kết request giữa gateway và service.
  app.use((_req, res, next) => {
    res.locals.requestId = randomUUID();

    res.setHeader(
      'X-Request-Id',
      res.locals.requestId,
    );

    next();
  });

  app.use(
    cors({
      origin: env.webOrigin,
      credentials: true,
      exposedHeaders: ['X-Request-Id', 'Retry-After'],
    }),
  );

  // Chỉ xác nhận gateway đang chạy.
  app.get('/health/live', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'api-gateway',
    });
  });

  const identityProxy = createProxyMiddleware<Request, Response>({
    target: env.identityPatientServiceUrl,

    // Chỉ chuyển tiếp nhóm endpoint /auth.
    pathFilter: (pathname) =>
      pathname === '/auth' ||
      pathname.startsWith('/auth/'),

    changeOrigin: true,

    // Tự đặt các forwarding header bên dưới.
    xfwd: false,

    proxyTimeout: 15_000,

    on: {
      proxyReq(proxyReq, req, res) {
        // Ghi đè header do client có thể tự gửi.
        proxyReq.setHeader(
          'X-Forwarded-For',
          req.socket.remoteAddress ?? '127.0.0.1',
        );

        proxyReq.setHeader(
          'X-Forwarded-Proto',
          req.protocol,
        );

        proxyReq.setHeader(
          'X-Forwarded-Host',
          req.get('host') ?? `localhost:${env.port}`,
        );

        proxyReq.removeHeader('Forwarded');

        proxyReq.setHeader(
          'X-Request-Id',
          res.locals.requestId,
        );
      },

      error(error, _req, res) {
        console.error('IDENTITY_PROXY_FAILED', {
          errorName: error.name,
        });

        if (!(res instanceof ServerResponse)) {
          res.destroy();
          return;
        }

        if (res.destroyed || res.writableEnded) {
          return;
        }

        if (res.headersSent) {
          res.destroy();
          return;
        }

        res.writeHead(502, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        });

        res.end(
          JSON.stringify({
            error: {
              code: 'UPSTREAM_UNAVAILABLE',
              message:
                'Chưa nhận được phản hồi hợp lệ từ dịch vụ tài khoản',
            },
          }),
        );
      },
    },
  });


  // [GATEWAY-S2: ADDED]
  // Chuyển tiếp request /access/* tới Access Service.
  const accessProxy = createProxyMiddleware<Request, Response>({
    target: env.accessServiceUrl,

    pathFilter: (pathname) =>
      pathname === '/access' ||
      pathname.startsWith('/access/'),

    changeOrigin: true,

    xfwd: false,

    proxyTimeout: 45_000,

    on: {
      proxyReq(proxyReq, req, res) {
        // Không tin các forwarding header do client tự gửi.
        proxyReq.setHeader(
          'X-Forwarded-For',
          req.socket.remoteAddress ?? '127.0.0.1',
        );

        proxyReq.setHeader(
          'X-Forwarded-Proto',
          req.protocol,
        );

        proxyReq.setHeader(
          'X-Forwarded-Host',
          req.get('host') ?? `localhost:${env.port}`,
        );

        proxyReq.removeHeader('Forwarded');

        proxyReq.setHeader(
          'X-Request-Id',
          res.locals.requestId,
        );
      },

      error(error, _req, res) {
        console.error('ACCESS_PROXY_FAILED', {
          errorName: error.name,
        });

        if (!(res instanceof ServerResponse)) {
          res.destroy();
          return;
        }

        if (res.destroyed || res.writableEnded) {
          return;
        }

        if (res.headersSent) {
          res.destroy();
          return;
        }

        res.writeHead(502, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        });

        res.end(
          JSON.stringify({
            error: {
              code: 'UPSTREAM_UNAVAILABLE',
              message: 'Không thể kết nối Access Service',
            },
          }),
        );
      },
    },
  });

  // Mount tại root để giữ nguyên đường dẫn /auth/...
  app.use(identityProxy);

  // Đăng ký proxy tại root để giữ nguyên đường dẫn /access/...
  app.use(accessProxy);
  // [GATEWAY-S2: END]
  // [GATEWAY-S2: END]
  // [GATEWAY-S3] Authenticated clinical routes; keep the original /clinical path.
  const clinicalProxy = createProxyMiddleware<Request, Response>({
    target: env.clinicalServiceUrl,
    pathFilter: (pathname) => pathname === '/clinical' || pathname.startsWith('/clinical/'),
    changeOrigin: true,
    xfwd: false,
    proxyTimeout: 15_000,
    on: {
      proxyReq(proxyReq, req, res) {
        proxyReq.setHeader('X-Forwarded-For', req.socket.remoteAddress ?? '127.0.0.1');
        proxyReq.setHeader('X-Forwarded-Proto', req.protocol);
        proxyReq.setHeader('X-Forwarded-Host', req.get('host') ?? `localhost:${env.port}`);
        proxyReq.removeHeader('Forwarded');
        proxyReq.setHeader('X-Request-Id', res.locals.requestId);
      },
      error(error, _req, res) {
        console.error('CLINICAL_PROXY_FAILED', { errorName: error.name });
        if (!(res instanceof ServerResponse)) { res.destroy(); return; }
        if (res.destroyed || res.writableEnded) return;
        if (res.headersSent) { res.destroy(); return; }
        res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ error: { code: 'UPSTREAM_UNAVAILABLE', message: 'Không thể kết nối Clinical Service' } }));
      },
    },
  });
  app.use(clinicalProxy);
  // [GATEWAY-S3: END]
  const diagnosticsProxy = createServiceProxy(
    env.diagnosticsServiceUrl,
    '/diagnostics',
    'DIAGNOSTICS'
  );

  const billingProxy = createServiceProxy(
    env.billingServiceUrl,
    '/billing',
    'BILLING'
  );

  app.use(diagnosticsProxy);
  app.use(billingProxy);
  if (env.pharmacyServiceUrl) app.use(createServiceProxy(env.pharmacyServiceUrl,'/pharmacy','PHARMACY')); 
  app.use((_req, res) => {
    res.status(404).json({
      error: {
        code: 'ROUTE_NOT_FOUND',
        message: 'Endpoint không tồn tại',
      },
    });
  });

  return app;
}
function createServiceProxy(
  target: string,
  prefix: string,
  serviceName: string
) {
  return createProxyMiddleware<Request, Response>({
    target,

    pathFilter: (pathname) =>
      pathname === prefix ||
      pathname.startsWith(`${prefix}/`),

    changeOrigin: true,
    xfwd: false,
    proxyTimeout: 15_000,

    on: {
      proxyReq(proxyReq, req, res) {
        proxyReq.setHeader(
          'X-Forwarded-For',
          req.socket.remoteAddress ?? '127.0.0.1'
        );

        proxyReq.setHeader(
          'X-Forwarded-Proto',
          req.protocol
        );

        proxyReq.setHeader(
          'X-Forwarded-Host',
          req.get('host') ?? `localhost:${env.port}`
        );

        proxyReq.removeHeader('Forwarded');

        proxyReq.setHeader(
          'X-Request-Id',
          res.locals.requestId
        );

        // Không chuyển tiếp key nội bộ do client gửi.
        proxyReq.removeHeader('X-SHMS-Service-Key');
        proxyReq.removeHeader('X-SHMS-Billing-Key');
      },

      error(error, _req, res) {
        console.error(`${serviceName}_PROXY_FAILED`, {
          errorName: error.name
        });

        if (!(res instanceof ServerResponse)) {
          res.destroy();
          return;
        }

        if (res.destroyed || res.writableEnded) {
          return;
        }

        if (res.headersSent) {
          res.destroy();
          return;
        }

        res.writeHead(502, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        });

        res.end(JSON.stringify({
          error: {
            code: 'UPSTREAM_UNAVAILABLE',
            message: `Không thể kết nối ${serviceName}`
          }
        }));
      },
    },
  });
}