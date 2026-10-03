import { Buffer } from 'node:buffer'

import bcrypt from 'bcryptjs'

import type { PasswordHasher } from '../../application/ports/password-hasher.js'

export class BcryptPasswordHasher implements PasswordHasher {

    async hash(plainTextPassword: string): Promise<string> {

        const passwordBytes = Buffer.byteLength(plainTextPassword, 'utf8');
        if (passwordBytes === 0 || passwordBytes > 72) {
            throw new RangeError(
                'Mật khẩu phải có từ 1 đến 72 byte UTF-8',
            );
        }
        return bcrypt.hash(plainTextPassword, 12);
    }

}