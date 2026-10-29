export const SCHEDULE_STATUSES = ['DRAFT', 'PUBLISHED', 'SUSPENDED', 'EXPIRED'] as const;
export type ScheduleStatus = typeof SCHEDULE_STATUSES[number];
export type ScheduleMode = 'IN_PERSON' | 'ONLINE';
export interface WeeklyWindow { dayOfWeek: number; startMinute: number; endMinute: number; mode: ScheduleMode; }
export interface ScheduleException { date: string; startMinute: number; endMinute: number; type: 'BLOCK'; reason: string; }
export interface ScheduleConfiguration {
  roomId: string | null;
  validFromDate: string;
  validToDate: string;
  weeklyWindows: WeeklyWindow[];
  exceptions: ScheduleException[];
  slotDurationMinutes: number;
  capacityPerSlot: number;
}
export interface WorkingInterval {
  date: string; startMinute: number; endMinute: number; mode: ScheduleMode;
  startAt: Date; endAt: Date; roomId: string | null;
}
export class ScheduleRuleError extends Error {
  constructor(message: string) { super(message); this.name = 'ScheduleRuleError'; }
}
export function rule(condition: unknown, message: string): asserts condition {
  if (!condition) throw new ScheduleRuleError(message);
}
const DAY = 86400000;
export function dateNumber(value: string): number {
  rule(/^20\d{2}-\d{2}-\d{2}$/.test(value), 'Ngày phải có dạng YYYY-MM-DD, trong 2000–2099');
  const n = Date.parse(`${value}T00:00:00Z`);
  rule(Number.isFinite(n) && new Date(n).toISOString().slice(0,10) === value, 'Ngày không tồn tại');
  return n;
}
export function nextDate(value: string): string { return new Date(dateNumber(value) + DAY).toISOString().slice(0,10); }
export function dayOfWeek(value: string): number { return new Date(dateNumber(value)).getUTCDay() || 7; }
export function localDate(at: Date, timeZone: string): string {
  const parts = formatter(timeZone).formatToParts(at);
  const get = (name: string) => parts.find(p => p.type === name)!.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}
function formatter(timeZone: string) {
  return new Intl.DateTimeFormat('en-CA', {timeZone, calendar:'iso8601', numberingSystem:'latn',
    year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', second:'2-digit', hourCycle:'h23'});
}
// Không mặc định UTC+7: timezone lấy từ cơ sở. Từ chối giờ DST không tồn tại/mơ hồ.
export function localClock(timeZone: string) {
  const fmt = formatter(timeZone);
  const offsets = new Map<string, number[]>();
  function wall(utc: number) {
    const p = fmt.formatToParts(new Date(utc));
    const get = (name: string) => Number(p.find(x => x.type === name)!.value);
    return Date.UTC(get('year'),get('month')-1,get('day'),get('hour'),get('minute'),get('second'));
  }
  return (date: string, minute: number): Date => {
    const target = dateNumber(date) + minute * 60000;
    const key = new Date(target).toISOString().slice(0,10);
    let os = offsets.get(key);
    if (!os) {
      const values = new Set<number>();
      for (let hour = -36; hour <= 36; hour += 6) {
        const sample = dateNumber(key) + hour*3600000;
        values.add(wall(sample)-sample);
      }
      os = [...values]; offsets.set(key,os);
    }
    const matches = os.map(o => target-o).filter(utc => wall(utc) === target);
    rule(matches.length === 1, `Giờ địa phương ${date}/${minute} không tồn tại hoặc mơ hồ do DST`);
    return new Date(matches[0]!);
  };
}
function clockRange(start: number, end: number) {
  rule(Number.isInteger(start) && Number.isInteger(end) && start >= 0 && start < end && end <= 1440,
    'Khoảng phút phải nguyên, 0 ≤ startMinute < endMinute ≤ 1440');
}
export function validateConfiguration(c: ScheduleConfiguration): void {
  const from = dateNumber(c.validFromDate), to = dateNumber(c.validToDate);
  rule(to >= from && (to-from)/DAY < 180, 'Khoảng hiệu lực phải từ 1 đến 180 ngày, tính cả ngày cuối');
  rule(Number.isInteger(c.slotDurationMinutes) && c.slotDurationMinutes >= 1 && c.slotDurationMinutes <= 1440, 'slotDurationMinutes phải từ 1 đến 1440');
  rule(Number.isInteger(c.capacityPerSlot) && c.capacityPerSlot >= 1 && c.capacityPerSlot <= 20, 'capacityPerSlot phải từ 1 đến 20');
  rule(c.weeklyWindows.length >= 1 && c.weeklyWindows.length <= 50, 'Cần 1–50 khoảng làm việc mỗi tuần');
  rule(c.exceptions.length <= 200, 'Tối đa 200 khoảng nghỉ ngoại lệ');
  const sorted = [...c.weeklyWindows].sort((a,b)=>a.dayOfWeek-b.dayOfWeek || a.startMinute-b.startMinute);
  sorted.forEach((w,i)=>{
    rule(Number.isInteger(w.dayOfWeek) && w.dayOfWeek >= 1 && w.dayOfWeek <= 7, 'dayOfWeek: 1=Thứ Hai, …, 7=Chủ nhật');
    rule(w.mode === 'IN_PERSON' || w.mode === 'ONLINE', 'mode không hợp lệ');
    clockRange(w.startMinute,w.endMinute);
    rule((w.endMinute-w.startMinute)%c.slotDurationMinutes === 0, 'Khoảng làm việc phải chia hết cho thời lượng slot');
    const prev = sorted[i-1];
    rule(!prev || prev.dayOfWeek !== w.dayOfWeek || prev.endMinute <= w.startMinute, 'Các khoảng làm việc không được chồng nhau, kể cả khác mode');
  });
  rule(!sorted.some(w=>w.mode === 'IN_PERSON') || c.roomId !== null, 'Khám trực tiếp bắt buộc có roomId');
  rule(sorted.some(w=>w.mode === 'IN_PERSON') || c.roomId === null, 'Lịch chỉ ONLINE phải có roomId=null');
  const exceptions = [...c.exceptions].sort((a,b)=>a.date.localeCompare(b.date) || a.startMinute-b.startMinute);
  exceptions.forEach((e,i)=>{
    const n = dateNumber(e.date); clockRange(e.startMinute,e.endMinute);
    rule(n >= from && n <= to, 'Ngày ngoại lệ phải nằm trong thời gian hiệu lực');
    rule(e.type === 'BLOCK' && e.reason.trim().length >= 1 && e.reason.length <= 500, 'Ngoại lệ chỉ hỗ trợ BLOCK và cần lý do 1–500 ký tự');
    const prev = exceptions[i-1];
    rule(!prev || prev.date !== e.date || prev.endMinute <= e.startMinute, 'Các khoảng nghỉ cùng ngày không được chồng nhau');
  });
}
export function expandSchedule(c: ScheduleConfiguration, timeZone: string, range?: {fromDate: string; toDate: string}): WorkingInterval[] {
  validateConfiguration(c);
  const start = Math.max(dateNumber(c.validFromDate), range ? dateNumber(range.fromDate) : -Infinity);
  const end = Math.min(dateNumber(c.validToDate), range ? dateNumber(range.toDate) : Infinity);
  const utc = localClock(timeZone), result: WorkingInterval[] = [];
  for (let day = start; day <= end; day += DAY) {
    const date = new Date(day).toISOString().slice(0,10);
    for (const w of c.weeklyWindows.filter(w=>w.dayOfWeek === dayOfWeek(date))) {
      let pieces = [{start:w.startMinute,end:w.endMinute}];
      for (const block of c.exceptions.filter(e=>e.date === date)) {
        pieces = pieces.flatMap(p=>{
          if (block.endMinute <= p.start || block.startMinute >= p.end) return [p];
          // Phần cắt phải nằm trên lưới slot của khoảng gốc.
          rule((Math.max(block.startMinute,w.startMinute)-w.startMinute)%c.slotDurationMinutes === 0 &&
            (Math.min(block.endMinute,w.endMinute)-w.startMinute)%c.slotDurationMinutes === 0, 'Ngoại lệ BLOCK phải khớp biên slot');
          return [ ...(p.start < block.startMinute ? [{start:p.start,end:block.startMinute}] : []),
            ...(block.endMinute < p.end ? [{start:block.endMinute,end:p.end}] : []) ];
        });
      }
      for (const p of pieces) {
        const startAt = utc(date,p.start), endAt = utc(date,p.end);
        rule(endAt.getTime()-startAt.getTime() === (p.end-p.start)*60000, 'Khoảng làm việc đi qua chuyển đổi DST; hãy tách sang ngày/giờ khác');
        result.push({date,startMinute:p.start,endMinute:p.end,mode:w.mode,startAt,endAt,roomId:w.mode === 'IN_PERSON' ? c.roomId : null});
      }
    }
  }
  return result.sort((a,b)=>a.startAt.getTime()-b.startAt.getTime());
}
export function firstOverlap(a: WorkingInterval[], b: WorkingInterval[], sameDoctor: boolean): {startAt: Date; endAt: Date} | null {
  let i = 0, j = 0;
  while (i < a.length && j < b.length) {
    const x = a[i]!, y = b[j]!;
    if (x.startAt < y.endAt && y.startAt < x.endAt && (sameDoctor || (x.roomId !== null && x.roomId === y.roomId))) {
      return {startAt:new Date(Math.max(x.startAt.getTime(),y.startAt.getTime())),endAt:new Date(Math.min(x.endAt.getTime(),y.endAt.getTime()))};
    }
    if (x.endAt <= y.endAt) i++; else j++;
  }
  return null;
}
