import { generateKeyPairSync } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  writeFileSync,
} from 'node:fs';
import { resolve } from 'node:path';

const keyDirectory = resolve(process.cwd(), '.keys');

const privateKeyPath = resolve(
  keyDirectory,
  'access-private.pem',
);

const publicKeyPath = resolve(
  keyDirectory,
  'access-public.pem',
);

const hasPrivateKey = existsSync(privateKeyPath);
const hasPublicKey = existsSync(publicKeyPath);

if (hasPrivateKey && hasPublicKey) {
  console.log('Cặp khóa đã tồn tại. Giữ nguyên khóa hiện có.');
} else if (hasPrivateKey || hasPublicKey) {
  throw new Error(
    'Chỉ có một file khóa. Hãy kiểm tra lại cặp khóa trước khi tiếp tục.',
  );
} else {
  mkdirSync(keyDirectory, { recursive: true });

  const { privateKey, publicKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,

    privateKeyEncoding: {
      type: 'pkcs8',
      format: 'pem',
    },

    publicKeyEncoding: {
      type: 'spki',
      format: 'pem',
    },
  });

  writeFileSync(privateKeyPath, privateKey, {
    flag: 'wx',
    mode: 0o600,
  });

  writeFileSync(publicKeyPath, publicKey, {
    flag: 'wx',
  });

  console.log('Đã tạo cặp khóa RSA trong thư mục .keys.');
}