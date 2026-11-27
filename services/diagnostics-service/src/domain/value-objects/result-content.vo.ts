import { fail } from '../errors.js';
import { allowedKeys, CONTROL, nonEmptyText, plainObject } from './validation.vo.js';
export type ResultFlag = 'NORMAL' | 'HIGH' | 'LOW' | 'CRITICAL' | 'UNKNOWN';
export interface ResultItem {
  code: string; name: string; value: string; unit: string;
  referenceRange: string; flag: ResultFlag;
}
export interface ResultContent {
  conclusion: string; notes: string; items: ResultItem[];
}
/** Immutable, validated clinical payload. Doesn't make a medical interpretation. */
export class DiagnosticResultContent {
  private constructor(private readonly payload: ResultContent) {}
  static parse(raw: unknown): DiagnosticResultContent {
    const b = plainObject(raw); allowedKeys(b, ['conclusion','notes','items']);
    if (!Array.isArray(b.items) || b.items.length > 500)
      fail('INVALID_INPUT','Giới hạn 500 chỉ số',400);
    const items: ResultItem[] = b.items.map(rawItem => {
      const item = plainObject(rawItem);
      allowedKeys(item,['code','name','value','unit','referenceRange','flag']);
      const flag = item.flag ?? 'UNKNOWN';
      if (!['NORMAL','HIGH','LOW','CRITICAL','UNKNOWN'].includes(String(flag)))
        fail('INVALID_INPUT','Cờ chỉ số không hợp lệ',400);
      const optional = (v:unknown,max:number):string =>
        v == null ? '' : typeof v==='string' && v.length<=max && !CONTROL.test(v)
          ? v : fail('INVALID_INPUT','Trường phụ không hợp lệ',400);
      return {
        code:nonEmptyText(item.code,'code',80),
        name:nonEmptyText(item.name,'name',200),
        value:nonEmptyText(item.value,'value',300),
        unit:optional(item.unit,50),
        referenceRange:optional(item.referenceRange,100),
        flag:flag as ResultFlag,
      };
    });
    return new DiagnosticResultContent({
      conclusion: nonEmptyText(b.conclusion,'conclusion',10000),
      notes: b.notes==null||b.notes==='' ? '' : nonEmptyText(b.notes,'notes',10000),
      items,
    });
  }
  toSnapshot(): ResultContent { return {...this.payload, items:this.payload.items.map(i=>({...i}))}; }
}
