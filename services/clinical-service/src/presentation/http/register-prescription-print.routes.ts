import type { Router } from 'express';
import type { PrescriptionPrintUseCase } from '../../application/usecases/prescription-print.use-case.js';
import { bearer } from './clinical-request.js';
import { renderPrescriptionPrintHtml, PRINT_HTML_CSP } from './views/prescription-print.html.js';

export function registerPrescriptionPrintRoutes(router: Router, useCase: PrescriptionPrintUseCase) {
  const path = '/visits/:id/prescriptions/:prescriptionId';
  // Data and HTML have the same permission and use case. Neither changes the prescription.
  router.get(`${path}/print-data`, async (req, res) => {
    const data = await useCase.execute(
      bearer(req),
      req.params.id,
      req.params.prescriptionId,
      req.query,
    );
    res.set('Cache-Control', 'no-store');
    res.set('X-Content-Type-Options', 'nosniff');
    res.json({ data });
  });
  router.get(`${path}/print`, async (req, res) => {
    const data = await useCase.execute(
      bearer(req),
      req.params.id,
      req.params.prescriptionId,
      req.query,
    );
    const html = renderPrescriptionPrintHtml(data);
    res.set({
      'Cache-Control': 'no-store',
      'Content-Security-Policy': PRINT_HTML_CSP,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'X-Frame-Options': 'DENY',
      'Content-Disposition': `inline; filename="prescription-${data.prescriptionId}.html"`,
    });
    res.type('html').send(html);
  });
}
