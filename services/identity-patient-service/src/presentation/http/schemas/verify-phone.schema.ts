import { z } from 'zod';

export const verifyPhoneSchema = z.strictObject({
  challengeId: z
    .string({
      error: 'challengeId phải là chuỗi',
    })
    .trim()
    .length(24, 'challengeId không hợp lệ')
    .regex(
      /^[a-f0-9]{24}$/i,
      'challengeId không hợp lệ',
    ),

  code: z
    .string({
      error: 'Mã OTP phải là chuỗi',
    })
    .length(6, 'Mã OTP phải gồm 6 chữ số')
    .regex(
      /^[0-9]{6}$/,
      'Mã OTP phải gồm 6 chữ số',
    ),
});