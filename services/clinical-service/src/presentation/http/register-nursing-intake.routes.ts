import { json, type Router } from 'express';

import type { NursingIntakeUseCases } from '../../application/usecases/nursing-intake.use-cases.js';

import { bearer, requireJson } from './clinical-request.js';

export function registerNursingIntakeRoutes(
  router: Router,
  useCases: NursingIntakeUseCases,
): void {

  // Điều dưỡng xem phiếu tiếp nhận
  router.get(
    '/visits/:id/nursing-intake',
    async (req, res) => {
      const data = await useCases.read(
        bearer(req),
        req.params.id,
        req.query,
      );

      res.json({ data });
    },
  );

  // Bác sĩ xem dữ liệu điều dưỡng
  router.get(
    '/visits/:id/nursing-intake/doctor',
    async (req, res) => {
      const data = await useCases.doctorRead(
        bearer(req),
        req.params.id,
        req.query,
      );

      res.json({ data });
    },
  );

  // Điều dưỡng tạo/cập nhật phiếu
  router.put(
    '/visits/:id/nursing-intake',

    requireJson,

    json({
      limit: '12kb',
      inflate: false,
      strict: true,
    }),

    async (req, res) => {
      const result = await useCases.write(
        bearer(req),
        req.params.id,
        req.body,
        req.query,
        req.get('idempotency-key'),
        res.locals.correlationId,
      );

      res
        .status(result.replayed ? 200 : 201)
        .json(result);
    },
  );
}