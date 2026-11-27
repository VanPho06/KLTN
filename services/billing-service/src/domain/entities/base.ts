export interface RecordBase {
    id: string;
    facilityId: string;
    createdAt: string;
    updatedAt: string;
    version: number;
}
export type SourceType = 'EXAM' | 'DIAGNOSTIC' | 'PROCEDURE' | 'DRUG' | 'TELECONSULT' | 'ADJUSTMENT' | 'OTHER';
export type CounterMethod = 'CASH' | 'CARD' | 'BANK_TRANSFER';
export interface InvoiceItem {
    itemId: string;
    chargeId: string;
    descriptionSnapshot: string;
    quantity: number;
    unitPrice: number;
    amount: number;
    sourceType: SourceType;
    sourceId: string;
    sourceLineId: string | null;
    serviceId: string;
}
