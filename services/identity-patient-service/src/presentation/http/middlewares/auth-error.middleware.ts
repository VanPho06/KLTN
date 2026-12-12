import type { ErrorRequestHandler } from 'express';
import { PasswordChangeRequiredError } from '../../../application/usecases/login.use-case.js';
import { PhoneAlreadyRegisteredError } from '../../../application/errors/phone-already-registered.error.js';
import {
  InvalidCredentialsError,
} from '../../../application/usecases/verify-credentials.use-case.js';
import {InvalidRegistrationInputError} from '../../../application/errors/invalid-registration-input.error.js';
import {
  InvalidPhoneVerificationInputError,
  PhoneVerificationNotAllowedError,
  PhoneVerificationDeliveryError,
  PhoneVerificationRateLimitError,
  PhoneVerificationUnavailableError,
  InvalidPhoneVerificationCodeError,
} from '../../../application/errors/phone-verification.errors.js';
export const authErrorHandler: ErrorRequestHandler = (
  error: unknown,
  _req,
  res,
  next,
) => {
  if (res.headersSent) {
    next(error);
    return;
  }
  if (error instanceof PasswordChangeRequiredError) {
    res.status(409).json({error:{code:'PASSWORD_CHANGE_REQUIRED',message:error.message}});return;
  }
  if (error instanceof InvalidPhoneVerificationCodeError) {
  res.status(400).json({
    error: {
      code: 'INVALID_OR_EXPIRED_OTP',
      message:
        'Mã xác minh không hợp lệ hoặc đã hết hiệu lực',
    },
  });

  return;
}
  if (error instanceof PhoneVerificationRateLimitError) {
  res.set(
    'Retry-After',
    String(error.retryAfterSeconds),
  );

  res.status(429).json({
    error: {
      code: 'OTP_RATE_LIMITED',
      message: 'Bạn gửi yêu cầu quá thường xuyên',
      retryAfterSeconds: error.retryAfterSeconds,
    },
  });

  return;
}

if (
  error instanceof InvalidPhoneVerificationInputError ||
  error instanceof PhoneVerificationNotAllowedError
) {
  res.status(400).json({
    error: {
      code: 'PHONE_VERIFICATION_NOT_ALLOWED',
      message: 'Không thể yêu cầu xác minh với thông tin này',
    },
  });

  return;
}

if (
  error instanceof PhoneVerificationDeliveryError ||
  error instanceof PhoneVerificationUnavailableError
) {
  console.error('PHONE_VERIFICATION_UNAVAILABLE', {
    errorName: error.name,
  });

  res.status(503).json({
    error: {
      code: 'PHONE_VERIFICATION_UNAVAILABLE',
      message:
        'Chưa thể xác nhận việc gửi mã. Vui lòng thử lại sau.',
    },
  });

  return;
}

  const errorType =
    typeof error === 'object' &&
    error !== null &&
    'type' in error
      ? error.type
      : undefined;

  let status = 500;
  let code = 'INTERNAL_ERROR';
  let message = 'Không thể xử lý yêu cầu lúc này';

  if(error instanceof PhoneAlreadyRegisteredError ) {
    res.status(409).json({
      error: {
        code: 'PHONE_ALREADY_REGISTERED',
        message: error.message,
      }
    });
    return;
  }
  if(error instanceof InvalidCredentialsError) {
    status = 400;
    code = 'INVALID_CREDENTIALS';
    message = error.message;
  }
  if(error instanceof InvalidRegistrationInputError) {
    status = 400;
    code = 'INVALID_REGISTRATION_INPUT';
    message = error.message;
  }
  if (error instanceof InvalidCredentialsError) {
    status = 401;
    code = 'INVALID_CREDENTIALS';
    message = 'Thông tin đăng nhập không hợp lệ';
  } else if (errorType === 'entity.parse.failed') {
    status = 400;
    code = 'INVALID_JSON';
    message = 'Nội dung JSON không hợp lệ';
  } else if (errorType === 'entity.too.large') {
    status = 413;
    code = 'PAYLOAD_TOO_LARGE';
    message = 'Dữ liệu gửi lên quá lớn';
  } else if (
    errorType === 'encoding.unsupported' ||
    errorType === 'charset.unsupported'
  ) {
    status = 415;
    code = 'UNSUPPORTED_ENCODING';
    message = 'Định dạng mã hóa không được hỗ trợ';
  } else {
    console.error('AUTH_REQUEST_FAILED', {
      errorName: error instanceof Error
        ? error.name
        : 'UnknownError',
    });
  }

  res.status(status).json({
    error: { code, message },
  });
};