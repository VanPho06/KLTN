import 'dotenv/config';
import express from 'express';
import mongoose from 'mongoose';
import { UserAccount } from './infrastructure/database/mongoose/models/user-account.model.js';
import { Patient } from './infrastructure/database/mongoose/models/patient.model.js';
import { OtpChallengeModel } from './infrastructure/database/mongoose/models/otp-challenges.model.js';
import { registerAuthRoutes } from './main/register-auth-routes.js';
const app = express();
const port = Number(process.env.PORT ?? 3001);




app.get('/health', (_req, res) => {
  res.status(200).json({ service: 'identity-patient', status: 'ok' });
});

app.get('/health/ready', async (_req, res) => {
  try {
    const db = mongoose.connection.db;

    if (!db) {
      res.status(503).json({ status: 'not_ready' });
      return;
    }

    await db.admin().ping();
    res.status(200).json({ status: 'ready', database: db.databaseName });
  } catch {
    res.status(503).json({ status: 'not_ready' });
  }
});

async function start(): Promise<void> {

  const mongoUri = process.env.MONGODB_URI;
  if (!mongoUri) throw new Error('Thiếu MONGODB_URI trong file .env');

  await mongoose.connect(mongoUri, { serverSelectionTimeoutMS: 5000 });
  await Promise.all([
    OtpChallengeModel.init(),
    UserAccount.init(),
    Patient.init(),
    OtpChallengeModel.init(),

  ]);
  app.set('trust proxy', 'loopback');
  console.log('Đã kết nối MongoDB');
  await registerAuthRoutes(app);
  app.use(express.json({ limit: '100kb' }));

  app.listen(port, '127.0.0.1', () => {
    console.log(`Service chạy tại http://localhost:${port}`);
  });
}
// app.use(express.json());
start().catch((error: unknown) => {
  console.error('Không thể khởi động service:', error);
  process.exitCode = 1;
});