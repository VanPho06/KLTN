import { z } from 'zod';

export const registerRequestSchema = z.strictObject({
  phone: z.string({
    error: 'Số điện thoại phải là chuỗi',
  }),

  password: z.string({
    error: 'Mật khẩu phải là chuỗi',
  }),
});