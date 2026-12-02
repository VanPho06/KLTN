import { observationType, observationValue, type ObservationType, type ObservationValue } from './clinical-observation.js';
import { alertContent, alertText, type AlertContent } from './patient-alert.js';

export type ObservationCorrection = { targetId: string; observationType: ObservationType; reason: string } &
  ({ action: 'CORRECT'; value: ObservationValue } | { action: 'VOID' });
export type HistoricalAlertCorrection = { targetId: string; reason: string } &
  ({ action: 'CORRECT'; content: AlertContent } | { action: 'VOID' });
export type HistoricalAlertOverlay = HistoricalAlertCorrection & { correctedBy: string; correctedAt: string };
const id = (x: unknown) => { if (typeof x !== 'string' || !/^[a-f0-9]{24}$/i.test(x)) throw new Error('ID đính chính không hợp lệ'); return x.toLowerCase(); };
function obj(x: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!x || typeof x !== 'object' || Array.isArray(x) || Object.keys(x).some(k => !keys.includes(k))) throw new Error('Trường đính chính không hợp lệ');
  return x as Record<string, unknown>;
}
function rows<T extends {targetId:string}>(raw: unknown, max: number, parse: (x:unknown)=>T): T[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > max) throw new Error('Danh sách đính chính vượt giới hạn');
  const out = raw.map(parse);
  if (new Set(out.map(x=>x.targetId)).size !== out.length) throw new Error('Không đính chính trùng bản ghi');
  return out.sort((a,b)=>a.targetId.localeCompare(b.targetId));
}
export function parseObservationCorrections(raw: unknown): ObservationCorrection[] {
  return rows(raw, 50, x => {
    const b = obj(x, ['targetId','observationType','reason','action','value']);
    const base = {targetId:id(b.targetId), observationType:observationType(b.observationType), reason:alertText(b.reason,'Lý do sinh hiệu',5,2000)};
    if (b.action === 'CORRECT') return {...base,action:'CORRECT' as const,value:observationValue(base.observationType,b.value)};
    if (b.action === 'VOID' && !Object.hasOwn(b,'value')) return {...base,action:'VOID' as const};
    throw new Error('Thao tác sinh hiệu không hợp lệ');
  });
}
export function parseHistoricalAlertCorrections(raw: unknown): HistoricalAlertCorrection[] {
  return rows(raw, 50, x => {
    const b = obj(x,['targetId','reason','action','content']);
    const base = {targetId:id(b.targetId),reason:alertText(b.reason,'Lý do cảnh báo lịch sử',5,2000)};
    if (b.action === 'CORRECT') {
      const c = obj(b.content,['alertType','code','description','severity']);
      if (Object.keys(c).length !== 4) throw new Error('Cần đủ nội dung cảnh báo');
      return {...base,action:'CORRECT' as const,content:alertContent({alertType:c.alertType,code:c.code,description:c.description,severity:c.severity})};
    }
    if (b.action === 'VOID' && !Object.hasOwn(b,'content')) return {...base,action:'VOID' as const};
    throw new Error('Thao tác cảnh báo lịch sử không hợp lệ');
  });
}
// The original alertSnapshot and its source revision never change. Overlay is a signed historical
// correction only, not a new PatientAlert revision and never a reason to hide a current allergy.
export function validateHistoricalAlertOverlay(raw:unknown, originalIds:readonly string[], signedAt:Date):HistoricalAlertOverlay[] {
  if (!Array.isArray(raw) || raw.length<1 || raw.length>100) throw new Error('Overlay cảnh báo không hợp lệ');
  const ids=new Set(originalIds);
  const parsed=rows(raw,100,x=>{
    const b=obj(x,['targetId','reason','action','content','correctedBy','correctedAt']);
    const {correctedBy,correctedAt,...command}=b;
    // parse one at a time, preserving canonical normalization.
    const c=parseHistoricalAlertCorrections([command])[0]!;
    if (!ids.has(c.targetId) || typeof correctedAt!=='string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(correctedAt) || new Date(correctedAt).toISOString()!==correctedAt || Date.parse(correctedAt)>+signedAt) throw new Error('Overlay sai liên kết/thời gian');
    return {...c,correctedBy:id(correctedBy),correctedAt};
  });
  // Accept only canonical stored values, including field values and order; hash binds the canonical projection.
  if (JSON.stringify(raw.map(x=>canonicalOverlay(x as HistoricalAlertOverlay)))!==JSON.stringify(parsed.map(canonicalOverlay))) throw new Error('Overlay không chuẩn hóa');
  return parsed;
}
export function canonicalOverlay(x:HistoricalAlertOverlay):unknown[] {
  return [x.targetId,x.action,x.reason,x.action==='CORRECT'?[x.content.alertType,x.content.code,x.content.description,x.content.severity]:null,x.correctedBy,x.correctedAt];
}
export function mergeHistoricalAlertOverlay(prior:readonly HistoricalAlertOverlay[], commands:readonly HistoricalAlertCorrection[], originalIds:readonly string[], staffId:string, now:Date):HistoricalAlertOverlay[] {
  const map=new Map(prior.map(x=>[x.targetId,x])); const ids=new Set(originalIds);
  for(const c of commands){
    if(!ids.has(c.targetId))throw new Error('Cảnh báo không thuộc snapshot gốc');
    const old=map.get(c.targetId);
    if(old && old.action===c.action && (old.action==='VOID'||c.action==='CORRECT'&&JSON.stringify(old.content)===JSON.stringify(c.content)))throw new Error('Đính chính cảnh báo không thay đổi');
    map.set(c.targetId,{...c,correctedBy:id(staffId),correctedAt:now.toISOString()});
  }
  return [...map.values()].sort((a,b)=>a.targetId.localeCompare(b.targetId));
}
