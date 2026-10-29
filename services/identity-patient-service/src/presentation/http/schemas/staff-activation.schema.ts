import { z } from 'zod';

export const requestStaffActivationSchema = z.strictObject({
  phone: z.string({ error: 'Số điện thoại phải là chuỗi' }),
});

export const verifyStaffActivationSchema = z.strictObject({
  challengeId: z.string({ error: 'challengeId phải là chuỗi' }),
  code: z.string({ error: 'OTP phải là chuỗi' }),
  newPassword: z.string({ error: 'Mật khẩu phải là chuỗi' }),
});
