import { Buffer } from 'node:buffer';
import { z } from 'zod';

export const loginRequestSchema = z.strictObject({
  identifier: z.strictObject({
    type: z.enum(['EMAIL', 'PHONE']),
    value: z.string().trim().min(1).max(254),
  }),

  password: z
    .string()
    .min(1, 'Vui lòng nhập mật khẩu')
    .refine(
      (value) => Buffer.byteLength(value, 'utf8') <= 72,
      {
        error: 'Mật khẩu vượt giới hạn 72 byte UTF-8 của bcrypt',
      },
    ),

  deviceName: z.string().trim().min(1).max(100).optional(),
});