import { check } from '../errors.js';
// MVP VND nguyên đồng: không dùng số thực để tính tiền. BigInt cho trung gian, giới hạn để JSON number an toàn.
export class Money {
    private constructor(readonly value: number) { }
    static of(value: unknown, signed = false): Money {
        check(typeof value === 'number' && Number.isSafeInteger(value) && Math.abs(value) <= 1000000000000 && (signed || value >= 0), 'INVALID_MONEY', 'Tiền VND phải là số nguyên hợp lệ', 400);
        return new Money(value);
    }
    static sum(values: readonly number[], signed = false): Money {
        return Money.of(Number(values.reduce((a, b) => a + BigInt(Money.of(b, signed).value), 0n)), signed);
    }
    times(quantity: number): Money {
        check(Number.isSafeInteger(quantity) && quantity > 0 && quantity <= 10000, 'INVALID_QUANTITY', 'Số lượng phải là số nguyên dương', 400);
        return Money.of(Number(BigInt(this.value) * BigInt(quantity)));
    }
    percent(basisPoints: number): Money {
        check(Number.isInteger(basisPoints) && basisPoints > 0 && basisPoints <= 10000, 'INVALID_PERCENT', 'Tỷ lệ từ 0.01 đến 100%', 400);
        return Money.of(Number((BigInt(this.value) * BigInt(basisPoints) + 5000n) / 10000n));
    }
}
