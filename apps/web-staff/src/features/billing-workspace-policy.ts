export type PriceWindow={id:string;status:string;effectiveFrom:string;effectiveTo:string|null;items:readonly {serviceId:string;price:number}[]};
export function priceState(p:PriceWindow,at:string){
 if(p.status==='DRAFT')return 'DRAFT';if(p.status==='CANCELLED')return 'CANCELLED';
 if(p.status==='EXPIRED')return 'EXPIRED';if(p.status!=='ACTIVE')return 'UNKNOWN';
 if(p.effectiveFrom>at)return 'FUTURE';if(p.effectiveTo!==null&&at>=p.effectiveTo)return 'EXPIRED';return 'CURRENT';
}
export function pricesAt(lists:readonly PriceWindow[],serviceId:string,at:string){return lists.filter(p=>['ACTIVE','EXPIRED'].includes(p.status)&&p.effectiveFrom<=at&&(p.effectiveTo===null||at<p.effectiveTo)).flatMap(p=>p.items.filter(i=>i.serviceId===serviceId).map(i=>({listId:p.id,price:i.price})));}
export function priceOverlap(lists:readonly PriceWindow[],ids:readonly string[],from:string,to:string|null,ignore?:string){return lists.filter(p=>p.id!==ignore&&['ACTIVE','EXPIRED'].includes(p.status)&& (p.effectiveTo===null||from<p.effectiveTo)&&(to===null||p.effectiveFrom<to)&&p.items.some(i=>ids.includes(i.serviceId)));}
export const fold=(s:string)=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/đ/g,'d').replace(/Đ/g,'D').toLowerCase().trim();
export function validPrice(s:string){return /^\d+$/.test(s.trim())&&Number.isSafeInteger(Number(s))&&Number(s)>=0&&Number(s)<=1e12;}
export function bulkPrice(s:string,pct:string){if(!validPrice(s)||!/^[-+]?\d+(\.\d{1,2})?$/.test(pct.trim()))throw Error('Giá hoặc phần trăm không hợp lệ');const p=Number(pct);if(p< -100||p>1000)throw Error('Phần trăm từ -100 đến 1000');const n=Math.round(Number(s)*(100+p)/100);if(!validPrice(String(n)))throw Error('Giá vượt giới hạn');return String(n);}
// CSV contract intentionally restricted to serviceCode,price (or serviceId,price). No formula evaluation.
export function parsePriceCsv(raw:string,services:readonly {id:string;serviceCode:string}[]){
 if(raw.length>250000)throw Error('Tệp quá lớn');const lines=raw.replace(/^\uFEFF/,'').trim().split(/\r?\n/);const head=lines.shift()?.trim();const sep=head?.includes(';')?';':',';
 const fields=(line:string)=>line.split(sep).map(x=>x.trim().replace(/^"([^"\r\n]*)"$/,'$1'));
 const header=fields(head??'');if(header.length!==2||!['serviceCode','serviceId'].includes(header[0])||header[1]!=='price'||!lines.length||lines.length>1000)throw Error('Mẫu CSV: serviceCode,price (1–1000 dòng)');
 const seen=new Set<string>();return lines.map((line,i)=>{const f=fields(line);const m=services.filter(s=>header[0]==='serviceId'?s.id===f[0]:s.serviceCode===f[0]);if(f.length!==2||m.length!==1||!validPrice(f[1]??'')||seen.has(m[0]?.id??''))throw Error(`Dòng ${i+2}: dịch vụ không hợp lệ/trùng hoặc giá sai`);seen.add(m[0].id);return {serviceId:m[0].id,price:f[1]};});
}
export function csvPrice(rows:readonly {serviceId:string;price:string}[]){if(rows.some(r=>! /^[a-f0-9]{24}$/.test(r.serviceId)||!validPrice(r.price)))throw Error('Dữ liệu xuất chưa hợp lệ');return '\uFEFFserviceId,price\r\n'+rows.map(r=>`${r.serviceId},${Number(r.price)}`).join('\r\n')+'\r\n';}
export async function collectPages<T>(loader:(page:number)=>Promise<{items:T[];hasMore:boolean}>,limit=100){const rows:T[]=[];for(let p=1;p<=limit;p++){const r=await loader(p);rows.push(...r.items);if(!r.hasMore)return rows;}throw Error('Dữ liệu vượt giới hạn; thu hẹp phạm vi, không dùng số liệu thiếu.');}
