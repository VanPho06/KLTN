import type { RequestHandler } from 'express';

import type {
  RequestPhoneVerificationUseCase,
} from '../../../application/usecases/request-phone-verification.use-case.js';

import type {
  PhoneVerificationRequestLimiter,
} from '../../../application/ports/phone-verification-request-limiter.js';

import {
  requestPhoneVerificationSchema,
} from '../schemas/request-phone-verification.schema.js';
import { VerifyPhoneUseCase } from '../../../application/usecases/verify-phone.use-case.js';
import { verifyPhoneSchema } from '../schemas/verify-phone.schema.js';

export class PhoneVerificationController {
  constructor(
    private readonly requestVerification:
      RequestPhoneVerificationUseCase,

    private readonly limiter:
      PhoneVerificationRequestLimiter,
      private readonly verifyPhone:
    VerifyPhoneUseCase,
  ) {}

  request: RequestHandler = async (req, res, next) => {
    try {
      const parsed =
        requestPhoneVerificationSchema.safeParse(req.body);

      if (!parsed.success) {
        res.status(400).json({
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Dữ liệu yêu cầu xác minh không hợp lệ',

            details: parsed.error.issues.map((issue) => ({
              field: issue.path.join('.') || 'body',
              message: issue.message,
            })),
          },
        });

        return;
      }

      await this.limiter.consumePhone(parsed.data.phone);

      const result = await this.requestVerification.execute(
        parsed.data,
      );

      res.status(202).json({
        data: {
          challengeId: result.challengeId,
          expiresAt: result.expiresAt.toISOString(),
        },

        message: 'Đã tiếp nhận yêu cầu gửi mã xác minh',
      });
    } catch (error: unknown) {
      next(error);
    }
  };
  verify: RequestHandler = async (req, res, next) => {
  try {
    const parsed = verifyPhoneSchema.safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Dữ liệu xác minh không hợp lệ',

          details: parsed.error.issues.map((issue) => ({
            field: issue.path.join('.') || 'body',
            message: issue.message,
          })),
        },
      });

      return;
    }

    const result = await this.verifyPhone.execute(
      parsed.data,
    );

    res.status(200).json({
      data: result,
      message:
        'Xác minh số điện thoại thành công. Bạn có thể đăng nhập.',
    });
  } catch (error: unknown) {
    next(error);
  }
};
}