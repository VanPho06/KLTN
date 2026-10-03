import { Buffer } from 'node:buffer';
import {
    createHmac,
    timingSafeEqual,
} from 'node:crypto';
import { OtpProtector } from '../../application/ports/otp-protector.js';

export class HmacOtpProtector implements OtpProtector {
    private readonly key: Buffer;
    constructor(secretHex: string) {
        if (!/^[a-f0-9]{64}$/i.test(secretHex)) {
            throw new Error(
                'OTP_HASH_SECRET phải gồm đúng 64 ký tự hex',
            );
        }

        this.key = Buffer.from(secretHex, 'hex');
    }

    //Overide
    hash(code: string, challengeId: string): string {
        const payload = JSON.stringify([
            'shms:phone-verification:v1',
            challengeId,
            code,
        ]);

        return createHmac('sha256', this.key)
            .update(payload)
            .digest('hex');
    }
    //overide
    verify(code: string, challengeId: string, expectedHash: string): boolean {
        if (!/^[a-f0-9]{64}$/i.test(expectedHash)) {
            return false;
        }
        const actual = Buffer.from(
            this.hash(code, challengeId),
            'hex',
        );
        const expected = Buffer.from(
            expectedHash,
            'hex',
        );
        return timingSafeEqual(actual, expected);
    }
}