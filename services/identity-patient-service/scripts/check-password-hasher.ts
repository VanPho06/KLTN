import assert from 'node:assert/strict';

import type { PasswordHasher } from
  '../src/application/ports/password-hasher.js';

import { BcryptPasswordHasher } from
  '../src/infrastructure/security/bcrypt-password-hasher.js';

import { BcryptPasswordVerifier } from
  '../src/infrastructure/security/bcrypt-password-verifier.js';

// 1. Chuẩn bị các đối tượng.
const hasher: PasswordHasher = new BcryptPasswordHasher();

const verifier = new BcryptPasswordVerifier();

// 2. Băm một mật khẩu mẫu.
const demoPassword = 'ShmsRegisterDemo@2026';

const passwordHash = await hasher.hash(demoPassword);

// 3. Hash phải khác mật khẩu ban đầu.
assert.notEqual(passwordHash, demoPassword);

// 4. Mật khẩu đúng phải được chấp nhận.
assert.equal(
  await verifier.verify(demoPassword, passwordHash),
  true,
);

// 5. Mật khẩu sai phải bị từ chối.
assert.equal(
  await verifier.verify('WrongPassword@2026', passwordHash),
  false,
);

// 6. Mật khẩu rỗng phải gây lỗi.
await assert.rejects(
  () => hasher.hash(''),
  RangeError,
);

// 7. Mật khẩu vượt 72 byte phải gây lỗi.
await assert.rejects(
  () => hasher.hash('a'.repeat(73)),
  RangeError,
);

// 8. Kiểm tra cả trường hợp ký tự tiếng Việt:
// 25 ký tự "ấ" tương ứng 75 byte UTF-8.
await assert.rejects(
  () => hasher.hash('ấ'.repeat(25)),
  RangeError,
);

console.log('PASS: Hash hoạt động với bộ kiểm tra đăng nhập.');

console.log('PASS: Từ chối mật khẩu rỗng hoặc vượt 72 byte.');