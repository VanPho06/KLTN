import { z } from 'zod';

export const requestPhoneVerificationSchema = z.strictObject({
  phone: z
    .string({
      error: 'Số điện thoại phải là chuỗi',
    })
    .trim()
    .regex(
      /^0\d{9}$/,
      'Số điện thoại phải gồm 10 chữ số và bắt đầu bằng 0',
    ),
});