import bcrypt from 'bcryptjs';

import type { PasswordVerifier } from
  '../../application/ports/password-verifier.js';

export class BcryptPasswordVerifier implements PasswordVerifier {
  verify(
    plainTextPassword: string,
    passwordHash: string,
  ): Promise<boolean> {
    return bcrypt.compare(plainTextPassword, passwordHash);
  }
}