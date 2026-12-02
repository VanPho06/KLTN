export function foldSearch(value: string) {
  return value.normalize('NFD').replace(/\p{M}/gu,'').replace(/[đĐ]/g,'d').toLowerCase().replace(/\s+/g,' ').trim();
}
export function textMatches(query:string, fields:(string|null|undefined)[]) {
  return !foldSearch(query) || fields.some(f=>typeof f==='string' && foldSearch(f).includes(foldSearch(query)));
}
export function elapsedMinutes(start:string|null|undefined,end:number|string):number|null {
  if(!start)return null;const a=Date.parse(start), b=typeof end==='number'?end:Date.parse(end);
  return Number.isFinite(a)&&Number.isFinite(b)&&b>=a?Math.floor((b-a)/60000):null;
}
export function waitMinutes(status:string,checkedInAt:string,calledAt:string|null,now:number,isToday:boolean) {
  // calledAt changes on RECALL. Only show live waiting, never claim first-call wait from it.
  return status==='WAITING'&&isToday?elapsedMinutes(checkedInAt,now):null;
}
export function serviceMinutes(status:string,start:string|null,end:string|null,now:number,isToday:boolean) {
  return status==='DONE'&&end?elapsedMinutes(start,end):status==='IN_SERVICE'&&isToday?elapsedMinutes(start,now):null;
}
export function formatMinutes(value:number|null) {return value===null?'—':value<60?`${value} phút`:`${Math.floor(value/60)}g ${value%60}p`;}
export function dayInZone(zone:string) {
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
  return ['year','month','day'].map(k=>parts.find(p=>p.type===k)?.value??'').join('-');
}
export function validId(s:string|null|undefined):s is string {return typeof s==='string'&&/^[a-f0-9]{24}$/i.test(s);}
export function queueLink(roomId:string,day:string,entryId:string) {return '/queue?'+new URLSearchParams({roomId,day,entryId}).toString();}
