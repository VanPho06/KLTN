import type { DatabaseHealthPort } from '../ports/database-health.port.js';
export class CheckReadinessUseCase {
  constructor(private readonly database: DatabaseHealthPort) {}
  async execute(): Promise<boolean> {
    try { await this.database.ping(); return true; }
    catch { return false; }
  }
}
