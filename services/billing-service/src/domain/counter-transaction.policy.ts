export const counterMethods=['CASH','CARD','BANK_TRANSFER'] as const;
export type CounterTransactionMethod=typeof counterMethods[number];
export function isCounterMethod(value:unknown):value is CounterTransactionMethod{return counterMethods.some(m=>m===value);}
export function transactionCode(prefix:'RFT'|'RCT',id:string){if(!/^[a-f0-9]{24}$/.test(id))throw Error('INVALID_TRANSACTION_ID');return prefix+'-'+id;}
