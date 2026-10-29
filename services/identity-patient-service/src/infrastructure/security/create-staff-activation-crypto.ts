import { randomInt } from 'node:crypto';
import { Types } from 'mongoose';
import type {
  StaffActivationCodeHasher, StaffActivationCrypto,
} from '../../application/ports/request-staff-activation.port.js';

export function createStaffActivationCrypto(hasher: StaffActivationCodeHasher): StaffActivationCrypto {
  return {
    generate: () => ({
      challengeId: new Types.ObjectId().toHexString(),
      code: randomInt(0, 1_000_000).toString().padStart(6, '0'),
    }),
    // Dùng cùng instance HMAC ở cả bước tạo mã và xác minh mã.
    hash: (code, challengeId) => hasher.hash(code, challengeId),
    verify: (code, challengeId, expectedHash) => hasher.verify(code, challengeId, expectedHash),
  };
}
