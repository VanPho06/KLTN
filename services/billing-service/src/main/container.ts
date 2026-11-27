import { ObjectId, type Db, type MongoClient } from 'mongodb';
import { createHash, randomUUID } from 'node:crypto';
import { MongoBillingStore } from '../infrastructure/database/mongodb/repositories/mongo-billing.repository.js';
import { HttpAccessDirectoryAdapter, HttpIamAdapter } from '../infrastructure/clients/http-directories.adapter.js';
import { PricingUseCases } from '../application/usecases/pricing.use-cases.js';
import { ChargeUseCases } from '../application/usecases/charges.use-cases.js';
import { InvoiceUseCases } from '../application/usecases/invoice.use-cases.js';
import { PaymentUseCases } from '../application/usecases/payment.use-cases.js';
import { DiscountUseCases } from '../application/usecases/discount.use-cases.js';
import { RefundUseCases } from '../application/usecases/refund.use-cases.js';
import { ReadUseCases } from '../application/usecases/read.use-cases.js';
import type { ClockIds } from '../application/ports/store.port.js';
import type { config } from './config.js';
export const clock: ClockIds = { now: () => new Date().toISOString(), id: () => new ObjectId().toHexString(), uuid: randomUUID, hash: v => createHash('sha256').update(JSON.stringify(v)).digest('hex') };
export function container(client: MongoClient, db: Db, cfg: ReturnType<typeof config>) { const store = new MongoBillingStore(client, db), directory = new HttpAccessDirectoryAdapter(cfg.access); return { auth: new HttpIamAdapter(cfg.iam, cfg.iamKey), pricing: new PricingUseCases(store, directory, clock), charges: new ChargeUseCases(store, directory, clock), invoices: new InvoiceUseCases(store, clock), payments: new PaymentUseCases(store, clock), discounts: new DiscountUseCases(store, clock), refunds: new RefundUseCases(store, clock), read: new ReadUseCases(store), store }; }
