import type { Actor } from '../dto/contracts.js';
import type { AccessDirectoryPort } from '../ports/directory.port.js';
import type { BillingStore, ClockIds, BillingSession } from '../ports/store.port.js';
import { PriceListEntity, type PriceList } from '../../domain/entities/price-list.entity.js';
import { BillingError, check } from '../../domain/errors.js';
import { obj, id, text, instant, amount, version } from '../validation/input.js';
import { audit, base, changed, required } from './common.js';
export class PricingUseCases {
    constructor(private readonly store: BillingStore, private readonly directory: AccessDirectoryPort, private readonly c: ClockIds) { }
    async create(a: Actor, token: string, raw: unknown) {
        const b = obj(raw, ['priceListCode', 'name', 'effectiveFrom', 'effectiveTo', 'items']);
        check(Array.isArray(b.items) && b.items.length > 0 && b.items.length <= 1000, 'INVALID_ITEMS', 'Danh sách giá 1–1000 dòng', 400);
        const items = b.items.map(raw => { const i = obj(raw, ['serviceId', 'price']); return { itemId: this.c.uuid(), serviceId: id(i.serviceId), price: amount(i.price), currency: 'VND' as const }; });
        const p: PriceList = { ...base(a.facilityId, this.c), priceListCode: b.priceListCode===undefined?'PL-'+this.c.id():text(b.priceListCode, 1, 40), name: text(b.name), effectiveFrom: instant(b.effectiveFrom), effectiveTo: b.effectiveTo === null || b.effectiveTo === undefined ? null : instant(b.effectiveTo), items, status: 'DRAFT' };
        PriceListEntity.validate(p);
        for (const i of items) {
            const service = await this.directory.service(token, i.serviceId);
            check(service.id === i.serviceId && service.facilityId === a.facilityId && service.status === 'ACTIVE', 'INVALID_SERVICE_REFERENCE');
        }
        return this.store.write(a.facilityId, async (s) => { check(!(await s.find('price_lists', { priceListCode: p.priceListCode }, { limit: 1 })).length, 'PRICE_CODE_EXISTS'); await s.insert('price_lists', p); await audit(s, a, this.c, 'PRICE_LIST_CREATED', p.id); return p; });
    }
    async updateDraft(a: Actor, token: string, rawId: unknown, raw: unknown) {
        const pid = id(rawId), b = obj(raw, ['expectedVersion', 'name', 'effectiveFrom', 'effectiveTo', 'items']), v = version(b.expectedVersion);
        check(Array.isArray(b.items) && b.items.length > 0 && b.items.length <= 1000, 'INVALID_ITEMS', 'Danh sách giá không hợp lệ', 400);
        const items = b.items.map(raw => { const i = obj(raw, ['serviceId', 'price']); return { itemId: this.c.uuid(), serviceId: id(i.serviceId), price: amount(i.price), currency: 'VND' as const }; });
        const data = { name: text(b.name), effectiveFrom: instant(b.effectiveFrom), effectiveTo: b.effectiveTo === undefined || b.effectiveTo === null ? null : instant(b.effectiveTo), items };
        const before = required(await this.store.read(a.facilityId, s => s.get('price_lists', pid)));
        PriceListEntity.validate({ ...before, ...data });
        for (const i of items) {
            const ref = await this.directory.service(token, i.serviceId);
            check(ref.id === i.serviceId && ref.facilityId === a.facilityId && ref.status === 'ACTIVE', 'INVALID_SERVICE_REFERENCE');
        }
        return this.store.write(a.facilityId, async (s) => { const current = required(await s.get('price_lists', pid)); check(current.version === v && current.status === 'DRAFT', 'PRICE_STATE_CONFLICT'); const next = changed({ ...current, ...data }, this.c); PriceListEntity.validate(next); await s.replace('price_lists', next, v); await audit(s, a, this.c, 'PRICE_LIST_UPDATED', pid); return next; });
    }
    async activate(a: Actor, token: string, rawId: unknown, raw: unknown) {
        const pid = id(rawId), b = obj(raw, ['expectedVersion']), v = version(b.expectedVersion);
        const draft = await this.store.read(a.facilityId, s => s.get('price_lists', pid));
        const p = required(draft);
        for (const i of p.items) {
            const ref = await this.directory.service(token, i.serviceId);
            check(ref.id === i.serviceId && ref.facilityId === a.facilityId && ref.status === 'ACTIVE', 'INVALID_SERVICE_REFERENCE');
        }
        return this.store.write(a.facilityId, async (s) => {
            const current = required(await s.get('price_lists', pid));
            check(current.version === v && current.status === 'DRAFT', 'PRICE_STATE_CONFLICT');
            PriceListEntity.validate(current);
            for (const status of ['ACTIVE', 'EXPIRED'] as const) {
                const others = await s.find('price_lists', { status }, { limit: 10001 });
                check(others.length <= 10000, 'PRICE_SCAN_LIMIT');
                check(!others.some(o => PriceListEntity.overlaps(current, o)), 'PRICE_WINDOW_OVERLAP', 'Trùng khoảng hiệu lực của dịch vụ');
            }
            const next = changed({ ...current, status: 'ACTIVE' as const }, this.c);
            await s.replace('price_lists', next, v);
            await audit(s, a, this.c, 'PRICE_LIST_ACTIVATED', pid);
            return next;
        });
    }
    async replacePriceList(a: Actor, token: string, rawId: unknown, raw: unknown) {
        const pid = id(rawId), b = obj(raw, ['expectedVersion','oldPriceListId','expectedOldVersion']);
        const v = version(b.expectedVersion), oldId = id(b.oldPriceListId), ov = version(b.expectedOldVersion);
        check(pid !== oldId, 'INVALID_PRICE_REPLACEMENT');
        const draft = required(await this.store.read(a.facilityId, s => s.get('price_lists', pid)));
        check(draft.status === 'DRAFT' && draft.version === v, 'PRICE_STATE_CONFLICT');
        for (const item of draft.items) {
            const ref = await this.directory.service(token, item.serviceId);
            check(ref.id === item.serviceId && ref.facilityId === a.facilityId && ref.status === 'ACTIVE', 'INVALID_SERVICE_REFERENCE');
        }
        return this.store.write(a.facilityId, async s => {
            const next = required(await s.get('price_lists', pid)), old = required(await s.get('price_lists', oldId));
            check(next.version === v && next.status === 'DRAFT' && old.version === ov && old.status === 'ACTIVE', 'PRICE_STATE_CONFLICT');
            PriceListEntity.validate(next); PriceListEntity.validate(old);
            const at = this.c.now(), cut = next.effectiveFrom;
            check(cut >= at && old.effectiveFrom < cut && (old.effectiveTo === null || cut <= old.effectiveTo), 'PRICE_REPLACEMENT_WINDOW_INVALID', 'Mốc thay thế phải ở tương lai, nằm trong kỳ giá cũ; không sửa hồi tố');
            check(old.items.length === next.items.length && old.items.every(i => next.items.some(n => n.serviceId === i.serviceId)), 'PRICE_REPLACEMENT_SERVICE_MISMATCH', 'Thay thế toàn bộ cùng danh sách dịch vụ; không bỏ sót dịch vụ');
            const shortened = changed({...old, effectiveTo: cut}, this.c);
            for (const status of ['ACTIVE','EXPIRED'] as const) {
                const rows = await s.find('price_lists', {status}, {limit:10001});
                check(rows.length <= 10000, 'PRICE_SCAN_LIMIT');
                check(!rows.some(o => PriceListEntity.overlaps(next, o.id === oldId ? shortened : o)), 'PRICE_WINDOW_OVERLAP', 'Trùng hiệu lực với bảng giá khác');
            }
            const activated = changed({...next,status:'ACTIVE' as const}, this.c);
            await s.replace('price_lists', shortened, ov);
            await s.replace('price_lists', activated, v);
            await audit(s,a,this.c,'PRICE_LIST_REPLACEMENT_SCHEDULED',oldId);
            await audit(s,a,this.c,'PRICE_LIST_ACTIVATED',pid);
            return activated;
        });
    }
    // S6 is authoritative; this is only a preflight at the server clock, not a reservation or price lock.
    async checkDiagnosticPrices(facility: unknown, raw: unknown) {
        const facilityId = id(facility), b = obj(raw,['serviceIds']);
        check(Array.isArray(b.serviceIds) && b.serviceIds.length >= 1 && b.serviceIds.length <= 100, 'INVALID_INPUT','Danh sách dịch vụ 1–100',400);
        const serviceIds = [...new Set(b.serviceIds.map(id))];
        const at = this.c.now();
        return this.store.read(facilityId, async s => {
            const items: {serviceId:string;status:string;price?:number;priceListId?:string}[] = [];
            for (const serviceId of serviceIds) {
                try { const price = await resolvePrice(s, serviceId, at); items.push({serviceId, status:price.price > 0 ? 'OK' : 'ZERO_PRICE', ...price}); }
                catch(e) { if (!(e instanceof BillingError) || !['PRICE_NOT_FOUND','PRICE_AMBIGUOUS'].includes(e.code)) throw e; items.push({serviceId,status:e.code}); }
            }
            return {at, items};
        });
    }
    async close(a: Actor, rawId: unknown, raw: unknown) { const pid = id(rawId), b = obj(raw, ['expectedVersion']), v = version(b.expectedVersion); return this.store.write(a.facilityId, async (s) => { const p = required(await s.get('price_lists', pid)); check(p.version === v, 'VERSION_CONFLICT'); let next: PriceList; const now = this.c.now(); if (p.status === 'DRAFT' || (p.status === 'ACTIVE' && p.effectiveFrom >= now))
        next = changed({ ...p, status: 'CANCELLED' }, this.c);
    else {
        check(p.status === 'ACTIVE' && p.effectiveFrom < now, 'PRICE_NOT_CLOSABLE');
        next = changed({ ...p, status: 'EXPIRED', effectiveTo: p.effectiveTo && p.effectiveTo < now ? p.effectiveTo : now }, this.c);
    } await s.replace('price_lists', next, v); await audit(s, a, this.c, 'PRICE_LIST_CLOSED', pid); return next; }); }
}
export async function resolvePrice(s: BillingSession, serviceId: string, at: string) { const matches: PriceList[] = []; for (const status of ['ACTIVE', 'EXPIRED'] as const) {
    const rows = await s.find('price_lists', { status }, { limit: 10001 });
    check(rows.length <= 10000, 'PRICE_SCAN_LIMIT');
    matches.push(...rows.filter(p => PriceListEntity.applies(p, serviceId, at)));
} check(matches.length === 1, matches.length ? 'PRICE_AMBIGUOUS' : 'PRICE_NOT_FOUND', 'Thiếu hoặc trùng giá hiệu lực tại thời điểm phát sinh'); const p = matches[0]!; return { price: p.items.find(i => i.serviceId === serviceId)!.price, priceListId: p.id }; }
// SHMS Billing Workspace B patch: v1
