import { createApp } from './app.js';
import { env } from './config/env.js';

const app = createApp();

const server = app.listen(env.port, '127.0.0.1', () => {
  console.log(
    `API Gateway chạy tại http://localhost:${env.port}`,
  );
});

server.on('error', (error) => {
  console.error('Không thể khởi động API Gateway:', error.message);
  process.exitCode = 1;
});