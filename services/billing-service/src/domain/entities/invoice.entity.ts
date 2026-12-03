import type { RecordBase, InvoiceItem } from './base.js';
import { Money } from '../value-objects/money.vo.js';
import { check } from '../errors.js';
import type { CancellationCredit, CancellationPending } from '../diagnostic-cancellation.policy.js';
export interface Invoice extends RecordBase {
    invoiceNo: string;
    patientId: string;
    visitId: string;
    items: InvoiceItem[];
    grossTotal: number;
    discountTotal: number;
    adjustmentTotal: number;
    netTotal: number;
    collectedAmount: number;
    refundedAmount: number;
    balanceDue: number;
    currency: 'VND';
    status: 'DRAFT' | 'ISSUED' | 'PARTIALLY_PAID' | 'PAID' | 'CANCELLED';
    issuedAt: string | null;
    issuedBy: string | null;
    drugCancellationRequested?: boolean;
    counterCheckoutKey?: string;
    counterCheckoutHash?: string;
    diagnosticCredits?: CancellationCredit[];
    diagnosticCancellation?: CancellationPending | null;
}
export class InvoiceEntity {
    static recalculate(i: Invoice): Invoice {
        check(i.items.length > 0 && i.items.length <= 500 && new Set(i.items.map(x => x.chargeId)).size === i.items.length, 'INVALID_INVOICE_ITEMS');
        if(i.items.some(x=>x.sourceType==='DRUG'))check(i.items.every(x=>x.sourceType==='DRUG'&&x.sourceId===i.items[0]!.sourceId)&&i.discountTotal===0&&i.adjustmentTotal===0&&(i.refundedAmount===0||i.drugCancellationRequested===true),'DRUG_INVOICE_LOCKED','Hóa đơn thuốc riêng; chưa hỗ trợ giảm giá, điều chỉnh, hoàn tiền');
        const grossTotal = Money.sum(i.items.map(x => x.amount)).value;
        const netTotal = Money.sum([grossTotal, -Money.of(i.discountTotal).value, Money.of(i.adjustmentTotal, true).value], true).value;
        check(netTotal >= 0 && i.refundedAmount >= 0 && i.collectedAmount >= i.refundedAmount, 'INVALID_INVOICE_TOTAL');
        const balanceDue = Money.sum([netTotal, -i.collectedAmount, i.refundedAmount], true).value;
        check(balanceDue >= 0, 'TOTAL_BELOW_NET_COLLECTED', 'Tổng phải thu không được thấp hơn số tiền thực thu');
        let status = i.status;
        if (status !== 'DRAFT' && status !== 'CANCELLED')
            status = balanceDue === 0 ? 'PAID' : i.collectedAmount - i.refundedAmount > 0 ? 'PARTIALLY_PAID' : 'ISSUED';
        check(!(i.items.some(x => x.sourceType === 'DIAGNOSTIC'&&!i.diagnosticCredits?.some(c=>c.chargeId===x.chargeId)) && netTotal === 0), 'ZERO_DIAGNOSTIC_INVOICE_UNSUPPORTED', 'CLS cần chứng từ thanh toán dương; miễn phí cần quy trình riêng');
        return { ...i, grossTotal, netTotal, balanceDue, status };
    }
    static assertVersion(i: Invoice, version: number): void { check(i.version === version, 'VERSION_CONFLICT', 'Hóa đơn đã thay đổi, tải lại'); }
    static assertCollectible(i: Invoice, amount: number): void { check(!i.diagnosticCancellation && i.drugCancellationRequested!==true && ['ISSUED', 'PARTIALLY_PAID'].includes(i.status) && Money.of(amount).value > 0 && amount <= i.balanceDue, 'PAYMENT_EXCEEDS_BALANCE', 'Không thể thu vượt số còn phải thu'); }
    static pay(i: Invoice, amount: number): Invoice { this.assertCollectible(i, amount); return this.recalculate({ ...i, collectedAmount: Money.sum([i.collectedAmount, amount]).value }); }
    static assertAdjustable(i: Invoice): void { check(!i.diagnosticCancellation&&!i.diagnosticCredits?.length,'DIAGNOSTIC_CANCELLATION_LOCKED','Hóa đơn đang hoặc đã điều chỉnh do hủy CLS'); check(!i.items.some(x=>x.sourceType==='DRUG'),'DRUG_INVOICE_LOCKED','Chưa hỗ trợ giảm giá/điều chỉnh thuốc'); check(['DRAFT', 'ISSUED', 'PARTIALLY_PAID'].includes(i.status), 'INVOICE_NOT_ADJUSTABLE'); }
    static assertRefundable(i: Invoice): void { check(!i.diagnosticCancellation&&!i.diagnosticCredits?.length,'DIAGNOSTIC_CANCELLATION_LOCKED','Hoàn tiền CLS phải theo nghĩa vụ hủy'); check(!i.items.some(x=>x.sourceType==='DRUG')||i.drugCancellationRequested===true,'DRUG_REFUND_UNSUPPORTED','Chưa có giao thức bù trừ thuốc'); check(['ISSUED', 'PARTIALLY_PAID', 'PAID'].includes(i.status), 'INVOICE_NOT_REFUNDABLE'); check(!i.items.some(x => x.sourceType === 'DIAGNOSTIC') || i.status !== 'PAID', 'DIAGNOSTIC_SETTLEMENT_LOCKED', 'Chưa có giao thức thu hồi quyền CLS; không hoàn hóa đơn CLS đã tất toán'); }
    static refund(i: Invoice, amount: number): Invoice { this.assertRefundable(i); check(Money.of(amount).value > 0, 'INVALID_REFUND'); return this.recalculate({ ...i, refundedAmount: Money.sum([i.refundedAmount, amount]).value }); }
}
