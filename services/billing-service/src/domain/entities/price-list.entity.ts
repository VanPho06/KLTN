import { check } from '../errors.js';
import { Money } from '../value-objects/money.vo.js';
import type { RecordBase } from './base.js';
export interface PriceList extends RecordBase {
    priceListCode: string;
    name: string;
    effectiveFrom: string;
    effectiveTo: string | null;
    items: {
        itemId: string;
        serviceId: string;
        price: number;
        currency: 'VND';
    }[];
    status: 'DRAFT' | 'ACTIVE' | 'EXPIRED' | 'CANCELLED';
}
export class PriceListEntity {
    static validate(p: PriceList): void {
        check(Number.isFinite(Date.parse(p.effectiveFrom)) && (p.effectiveTo === null || Date.parse(p.effectiveTo) > Date.parse(p.effectiveFrom)), 'INVALID_EFFECTIVE_WINDOW', 'Khoảng hiệu lực không hợp lệ', 400);
        check(p.items.length > 0 && p.items.length <= 1000 && new Set(p.items.map(i => i.serviceId)).size === p.items.length, 'DUPLICATE_OR_EMPTY_PRICE_ITEMS', 'Dịch vụ trùng hoặc danh sách rỗng', 400);
        for (const i of p.items)
            Money.of(i.price);
    }
    static overlaps(a: PriceList, b: PriceList): boolean {
        return a.items.some(i => b.items.some(j => i.serviceId === j.serviceId)) && Date.parse(a.effectiveFrom) < (b.effectiveTo === null ? Infinity : Date.parse(b.effectiveTo)) && Date.parse(b.effectiveFrom) < (a.effectiveTo === null ? Infinity : Date.parse(a.effectiveTo));
    }
    static applies(p: PriceList, serviceId: string, at: string): boolean {
        return (p.status === 'ACTIVE' || p.status === 'EXPIRED') && p.effectiveFrom <= at && (p.effectiveTo === null || at < p.effectiveTo) && p.items.some(i => i.serviceId === serviceId);
    }
}
