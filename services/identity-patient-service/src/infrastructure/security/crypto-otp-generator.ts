import {randomInt} from 'crypto';
import { OtpGenerator } from '../../application/ports/otp-generator.js';

export class CryptoOtpGenerator implements OtpGenerator {
    generate(): string {
        const value = randomInt(0, 1_000_000);
        return value.toString().padStart(6, '0');
    }
}