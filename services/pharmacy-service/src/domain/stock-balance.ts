/** Exact base-unit arithmetic; values are thousandths of a base unit. */
export const MAX_STOCK = 999999999999n;
export type StockBalance = { onHand: bigint; reserved: bigint };
export type StockResult = { ok: true; balance: StockBalance } | { ok: false; code: 'STOCK_INCONSISTENT' | 'INVALID_QUANTITY' | 'INSUFFICIENT_AVAILABLE_STOCK' | 'INSUFFICIENT_RESERVED_STOCK' };
export function validStock(b: StockBalance): boolean {
  return b.onHand >= 0n && b.onHand <= MAX_STOCK && b.reserved >= 0n && b.reserved <= b.onHand;
}
/** Pure policy only. Persist using an atomic transaction + optimistic version check. */
export function changeStock(b: StockBalance, operation: 'ISSUE' | 'RESERVE' | 'RELEASE' | 'DISPENSE', amount: bigint): StockResult {
  if (!validStock(b)) return { ok: false, code: 'STOCK_INCONSISTENT' };
  if (amount <= 0n || amount > MAX_STOCK) return { ok: false, code: 'INVALID_QUANTITY' };
  if (operation === 'ISSUE' || operation === 'RESERVE') {
    if (amount > b.onHand - b.reserved) return { ok: false, code: 'INSUFFICIENT_AVAILABLE_STOCK' };
    return { ok: true, balance: operation === 'ISSUE' ? {onHand: b.onHand - amount, reserved: b.reserved} : {onHand: b.onHand, reserved: b.reserved + amount} };
  }
  if (amount > b.reserved) return { ok: false, code: 'INSUFFICIENT_RESERVED_STOCK' };
  return { ok: true, balance: {onHand: operation === 'DISPENSE' ? b.onHand - amount : b.onHand, reserved: b.reserved - amount} };
}
export function reconcileStock(b: StockBalance, ledgerTotal: bigint) {
  return { consistent: validStock(b) && ledgerTotal === b.onHand, difference: b.onHand - ledgerTotal };
}
