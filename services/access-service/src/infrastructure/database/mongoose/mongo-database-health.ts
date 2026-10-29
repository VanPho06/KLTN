import type { Connection } from 'mongoose';
import type { DatabaseHealthPort } from '../../../application/ports/database-health.port.js';
export class MongoDatabaseHealth implements DatabaseHealthPort {
  constructor(private readonly connection: Connection) {}
  async ping(): Promise<void> {
    const db = this.connection.db;
    if (this.connection.readyState !== 1 || !db || db.databaseName !== 'shms_access') {
      throw new Error('Database chưa sẵn sàng');
    }
    await db.command({ ping: 1 }, { timeoutMS: 2000 });
  }
}
