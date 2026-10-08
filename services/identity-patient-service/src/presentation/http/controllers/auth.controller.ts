import type { Request, Response } from 'express';
import type { AuthenticatedRequestHandler } from '../types/authenticated-request-handler.js';
import type {
  LoginUseCase,
} from '../../../application/usecases/login.use-case.js';

import {
  loginRequestSchema,
} from '../schemas/login-request.schema.js';
import type { RegisterPatientAccountUseCase } from
  '../../../application/usecases/register-patient-account.use-case.js';

import { registerRequestSchema } from
  '../schemas/register-request.schema.js';
export class AuthController {
  constructor(
    private readonly loginUseCase: LoginUseCase,
    private readonly secureCookies: boolean,
    private readonly registerPatientAccountUseCase:
      RegisterPatientAccountUseCase,
  ) { }
  readonly me: AuthenticatedRequestHandler = async (_req, res, next) => {
    const account = res.locals.authenticatedAccount;

    if (!account) {
      next(new Error('Route /me thiếu middleware xác thực'));
      return;
    }

    res.status(200).json({ account });
  }
  readonly login = async (req: Request, res: Response,): Promise<void> => {
    const parsed = loginRequestSchema.safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Dữ liệu đăng nhập không hợp lệ',
          details: parsed.error.issues.map((issue) => ({
            field: issue.path.join('.'),
            message: issue.message,
          })),
        },
      });

      return;
    }

    const body = parsed.data;

    const result = await this.loginUseCase.execute({
      identifier: body.identifier,
      password: body.password,

      deviceInfo: {
        userAgent: (req.get('user-agent') ?? '').slice(0, 512),

        ...(body.deviceName
          ? { deviceName: body.deviceName }
          : {}),
      },
    });

    const cookieName = this.secureCookies
      ? '__Host-shms_rt'
      : 'shms_rt';

    res.cookie(cookieName, result.refreshToken, {
      httpOnly: true,
      secure: this.secureCookies,
      sameSite: 'lax',
      path: '/',
      expires: result.refreshTokenExpiresAt,
    });

    res.status(200).json({
      account: result.account,
      accessToken: result.accessToken,
      tokenType: result.tokenType,
      expiresIn: result.expiresIn,
    });
  };

  readonly registerPatientAccount = async (req: Request, res: Response): Promise<void> => {
    const parsed = registerRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Dữ liệu đăng ký không hợp lệ',

          details: parsed.error.issues.map((issue) => ({
            field: issue.path.join('.') || 'body',
            message: issue.message,
          })),
        },
      });

      return;
    }
    const account = await this.registerPatientAccountUseCase.execute({
      phone: parsed.data.phone,
      password: parsed.data.password,
    });

    res.status(201).json({
      account,
      messege: 'Tài khoản bệnh nhân đã được tạo thành công. Vui lòng kiểm tra số điện thoại để xác nhận tài khoản.',
    });
  }
}