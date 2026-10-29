import mongoose from 'mongoose';
export async function connectAccessDatabase(uri: string): Promise<void> {
  // Tắt tạo collection/index ngầm; thao tác này có lệnh riêng để dễ kiểm soát.
  await mongoose.connect(uri, {
    serverSelectionTimeoutMS: 5000,
    autoIndex: false,
    autoCreate: false,
  });
  if (mongoose.connection.db?.databaseName !== 'shms_access') {
    await mongoose.disconnect();
    throw new Error('S2 phải dùng database shms_access; kiểm tra MONGODB_URI');
  }
}
