import type { RecordBase, SourceType } from './base.js';
import { Money } from '../value-objects/money.vo.js';
import { check } from '../errors.js';
export interface Charge extends RecordBase {
    chargeCode: string;
    patientId: string;
    visitId: string;
    sourceType: SourceType;
    sourceId: string;
    sourceLineId: string | null;
    sourceEventId: string | null;
    serviceId: string;
    descriptionSnapshot: string;
    quantity: number;
    unitPrice: number;
    amount: number;
    currency: 'VND';
    invoiceId: string | null;
    status: 'ACTIVE' | 'INVOICED' | 'VOIDED';
    createdBy: string;
    priceListId: string | null;
    pricedAt: string;
}
export class ChargeEntity {
    static amount(quantity: number, price: number): number { return Money.of(price).times(quantity).value; }
    static assertBillable(c: Charge): void { check(c.status === 'ACTIVE' && c.invoiceId === null && c.amount === this.amount(c.quantity, c.unitPrice), 'CHARGE_NOT_BILLABLE'); }
}
