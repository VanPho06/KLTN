import type { ScheduleConfiguration, ScheduleMode, ScheduleReviewInput, ScheduleReviewResult } from './scheduling-api';
export type WindowForm = {dayOfWeek:number;start:string;end:string;mode:ScheduleMode};
export type ExceptionForm = {date:string;start:string;end:string;reason:string};
const DAY=86400000;
export function dayNumber(value:string):number {
  if (!/^20\d{2}-\d{2}-\d{2}$/.test(value)) throw Error('Ngày phải trong giai đoạn 2000–2099.');
  const n=Date.parse(value+'T00:00:00Z');
  if (!Number.isFinite(n)||new Date(n).toISOString().slice(0,10)!==value) throw Error('Ngày không hợp lệ.');
  return n;
}
export function dateRange(from:string,to:string,max=180):number {
  const days=(dayNumber(to)-dayNumber(from))/DAY+1;
  if(days<1||days>max)throw Error(`Khoảng ngày phải từ 1 đến ${max} ngày.`);
  return days;
}
export function addDays(date:string,days:number):string {return new Date(dayNumber(date)+days*DAY).toISOString().slice(0,10);}
export function minute(value:string,end=false):number {
  if(end&&value==='24:00')return 1440;
  if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(value))throw Error('Giờ phải có dạng HH:mm (24:00 chỉ dùng ở giờ kết thúc).');
  const [h,m]=value.split(':').map(Number);return h*60+m;
}
export function clock(n:number):string {return `${String(Math.floor(n/60)).padStart(2,'0')}:${String(n%60).padStart(2,'0')}`;}
function period(start:string,end:string){const a=minute(start),b=minute(end,true);if(a>=b)throw Error('Giờ kết thúc phải lớn hơn giờ bắt đầu.');return {a,b};}
function integer(s:string,min:number,max:number,label:string){if(!/^\d+$/.test(s)||!Number.isSafeInteger(Number(s))||Number(s)<min||Number(s)>max)throw Error(`${label} phải là số nguyên ${min}–${max}.`);return Number(s);}
export function validateWindows(windows:WindowForm[],duration:number){
  if(!windows.length||windows.length>50)throw Error('Cần 1–50 khoảng làm việc mỗi tuần.');
  if(!Number.isInteger(duration)||duration<1||duration>1440)throw Error('Thời lượng slot không hợp lệ.');
  const out=windows.map(w=>{if(!Number.isInteger(w.dayOfWeek)||w.dayOfWeek<1||w.dayOfWeek>7||!['IN_PERSON','ONLINE'].includes(w.mode))throw Error('Ngày hoặc hình thức không hợp lệ.');const {a,b}=period(w.start,w.end);if((b-a)%duration)throw Error('Khoảng làm việc phải chia hết cho thời lượng slot.');return {dayOfWeek:w.dayOfWeek,startMinute:a,endMinute:b,mode:w.mode};}).sort((a,b)=>a.dayOfWeek-b.dayOfWeek||a.startMinute-b.startMinute);
  for(let i=1;i<out.length;i++){const a=out[i-1],b=out[i];if(a.dayOfWeek===b.dayOfWeek&&a.endMinute>b.startMinute)throw Error('Các ca làm việc cùng ngày không được chồng nhau.');}
  return out;
}
export function addShift(windows:WindowForm[],days:number[],start:string,end:string,mode:ScheduleMode,duration:string):WindowForm[]{
  if(!days.length)throw Error('Chọn ít nhất một ngày.');
  const next=[...windows,...Array.from(new Set(days)).map(dayOfWeek=>({dayOfWeek,start,end,mode}))];validateWindows(next,integer(duration,1,1440,'Thời lượng slot'));return next.sort((a,b)=>a.dayOfWeek-b.dayOfWeek||minute(a.start)-minute(b.start));
}
export function validateExceptions(exceptions:ExceptionForm[],windows:ReturnType<typeof validateWindows>,duration:number,from:string,to:string){
  if(exceptions.length>200)throw Error('Tối đa 200 ngoại lệ.');
  const out=exceptions.map(e=>{dayNumber(e.date);if(e.date<from||e.date>to)throw Error('Ngày nghỉ ngoài hiệu lực.');const {a,b}=period(e.start,e.end);const reason=e.reason.trim();if(!reason||reason.length>500||/[\u0000-\u001f]/.test(reason))throw Error('Lý do nghỉ phải có 1–500 ký tự, không có ký tự điều khiển.');const day=new Date(dayNumber(e.date)).getUTCDay()||7;for(const w of windows.filter(w=>w.dayOfWeek===day)){const x=Math.max(a,w.startMinute),y=Math.min(b,w.endMinute);if(x<y&&((x-w.startMinute)%duration||(y-w.startMinute)%duration))throw Error('Ngoại lệ nghỉ phải khớp biên slot.');}return {date:e.date,startMinute:a,endMinute:b,type:'BLOCK' as const,reason};}).sort((a,b)=>a.date.localeCompare(b.date)||a.startMinute-b.startMinute);
  for(let i=1;i<out.length;i++){const a=out[i-1],b=out[i];if(a.date===b.date&&a.endMinute>b.startMinute)throw Error('Các ngoại lệ cùng ngày không được chồng nhau.');}return out;
}
export function addRest(exceptions:ExceptionForm[],windows:WindowForm[],duration:string,validFrom:string,validTo:string,from:string,to:string,preset:'FULL'|'AM'|'PM'|'CUSTOM',start:string,end:string,reason:string):ExceptionForm[]{
  const count=dateRange(from,to);dateRange(validFrom,validTo);if(from<validFrom||to>validTo)throw Error('Ngày nghỉ ngoài hiệu lực.');const d=integer(duration,1,1440,'Thời lượng slot'),ws=validateWindows(windows,d);
  const {a,b}=preset==='FULL'?{a:0,b:1440}:preset==='AM'?{a:0,b:720}:preset==='PM'?{a:720,b:1440}:period(start,end);
  const added:ExceptionForm[]=[];for(let i=0;i<count;i++){const date=addDays(from,i),day=new Date(dayNumber(date)).getUTCDay()||7;for(const w of ws.filter(w=>w.dayOfWeek===day)){const x=Math.max(a,w.startMinute),y=Math.min(b,w.endMinute);if(x<y)added.push({date,start:clock(x),end:clock(y),reason:reason.trim()});}}
  if(!added.length)throw Error('Không có ca làm việc trong khoảng nghỉ đã chọn.');const next=[...exceptions,...added];validateExceptions(next,ws,d,validFrom,validTo);return next.sort((a,b)=>a.date.localeCompare(b.date)||minute(a.start)-minute(b.start));
}
export function buildConfiguration(input:{roomId:string;from:string;to:string;duration:string;capacity:string;windows:WindowForm[];exceptions:ExceptionForm[]}):ScheduleConfiguration {
  dateRange(input.from,input.to);const slotDurationMinutes=integer(input.duration,1,1440,'Thời lượng slot'),capacityPerSlot=integer(input.capacity,1,20,'Sức chứa');const weeklyWindows=validateWindows(input.windows,slotDurationMinutes);const inPerson=weeklyWindows.some(w=>w.mode==='IN_PERSON');if(inPerson&&!input.roomId)throw Error('Khám trực tiếp bắt buộc chọn phòng.');if(!inPerson&&input.roomId)throw Error('Lịch chỉ trực tuyến không được gắn phòng.');return {roomId:input.roomId||null,validFromDate:input.from,validToDate:input.to,slotDurationMinutes,capacityPerSlot,weeklyWindows,exceptions:validateExceptions(input.exceptions,weeklyWindows,slotDurationMinutes,input.from,input.to)};
}
export function reviewFingerprint(input:ScheduleReviewInput):string {return JSON.stringify(input);}
export function reviewMatches(review:{fingerprint:string;result:ScheduleReviewResult}|null,input:ScheduleReviewInput|null):boolean {return !!review&&!!input&&review.result.previewOnly===true&&review.fingerprint===reviewFingerprint(input);}
