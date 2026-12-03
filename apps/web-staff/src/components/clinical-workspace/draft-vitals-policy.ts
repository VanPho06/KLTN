// SHMS clinical draft/vitals recovery. Mirrors S3 technical validation; not clinical reference ranges.
export type ClinicalDraftTab='record'|'diagnosis'|'vitals'|'alerts'|'prescriptions'|'diagnostics'|'history';
const groups:Record<string,{tab:ClinicalDraftTab;label:string}>={
 record:{tab:'record',label:'Nội dung phiếu khám'}, diagnoses:{tab:'diagnosis',label:'Chẩn đoán'},
 'vitals-batch':{tab:'vitals',label:'Nhập nhanh sinh hiệu / yêu cầu lưu chưa xác nhận'},
 'vitals-single':{tab:'vitals',label:'Ghi một chỉ số hoặc đính chính sinh hiệu'},
 alerts:{tab:'alerts',label:'Cảnh báo đang nhập hoặc chỉnh sửa'}, prescription:{tab:'prescriptions',label:'Nội dung đơn thuốc'},
 'rx-modal':{tab:'prescriptions',label:'Thu hồi / thay thế đơn thuốc đang mở'}, diagnostics:{tab:'diagnostics',label:'Nội dung chỉ định CLS'},
 amendment:{tab:'history',label:'Nội dung đính chính bệnh án'}
};
export function dirtyGroups(map:Readonly<Record<string,boolean>>){return Object.keys(map).filter(k=>map[k]).map(key=>({key,...(groups[key]??{tab:'record' as const,label:'Nội dung chưa lưu ('+key+')'})}));}
export const vitalKinds=[['BLOOD_PRESSURE','mm[Hg]'],['HEART_RATE','/min'],['TEMPERATURE','Cel'],['SPO2','%'],['RESPIRATORY_RATE','/min'],['HEIGHT','cm'],['WEIGHT','kg']] as const;
export function vitalError(type:string,raw:string,other=''):string|null{
 const a=raw.trim(),b=other.trim();if(!a&&!(type==='BLOOD_PRESSURE'&&b))return null;
 const finite=(s:string)=>!!s&&Number.isFinite(Number(s))&&Math.abs(Number(s))<=1000000;
 if(type==='BLOOD_PRESSURE')return finite(a)&&finite(b)&&Number.isInteger(Number(a))&&Number.isInteger(Number(b))&&Number(a)>=0&&Number(b)>=0?null:'Nhập đủ tâm thu và tâm trương bằng số nguyên không âm, tối đa 1.000.000.';
 if(!finite(a))return 'Nhập số hữu hạn trong giới hạn kỹ thuật ±1.000.000.';
 const n=Number(a);
 if((type==='HEIGHT'||type==='WEIGHT')&&n<=0)return 'Giá trị phải lớn hơn 0.';
 if((type==='HEART_RATE'||type==='RESPIRATORY_RATE')&&(!Number.isInteger(n)||n<0))return 'Nhập số nguyên không âm.';
 if(type==='SPO2'&&(n<0||n>100))return 'Nhập giá trị từ 0 đến 100%.';
 return null;
}
export function measurementError(date:Date,serviceDate:string,zone:string,now=Date.now()):string|null{
 if(!Number.isFinite(+date)||+date>now+60000)return 'Thời điểm đo không hợp lệ hoặc vượt quá giờ hiện tại 60 giây.';
 try{const parts=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(date);const get=(t:string)=>parts.find(p=>p.type===t)?.value;
 if(`${get('year')}-${get('month')}-${get('day')}`!==serviceDate)return 'Thời điểm đo phải thuộc ngày khám '+serviceDate+' theo múi giờ cơ sở.';}catch{return 'Không xác định được múi giờ cơ sở. Hãy tải lại lượt khám.';}
 return null;
}
// Only an explicit first-attempt S3 rejection proves no observation was committed.
// A failed retry after an ambiguous outcome must NOT unlock a new write.
export function rejectedVitalWrite(status:number|undefined,code:string|undefined,retry:boolean):boolean{
 if(retry)return false;
 return (status===400&&code==='INVALID_INPUT')||(status===409&&['VERSION_CONFLICT','INVALID_VISIT_STATE','INVALID_RECORD_STATE','OBSERVATION_LIMIT_REACHED','VERSION_LIMIT_REACHED'].includes(code??''))||(status===403&&code==='FORBIDDEN')||(status===401&&['AUTHENTICATION_REQUIRED','INVALID_ACCESS_TOKEN','ACCESS_TOKEN_EXPIRED'].includes(code??''));
}
// JSON objects: field order is not a content edit. Array order is preserved.
export function stableJson(value:unknown):string|undefined{return JSON.stringify(value,(_k,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);}
