/** Pure computations: no MongoDB, Express, IAM SDK, or solver dependencies. */
export interface TimeWindow { startMinute: number; endMinute: number }
export function subtractBlockedWindows(windows: readonly TimeWindow[], blocked: readonly TimeWindow[]): TimeWindow[] {
  let result = windows.map(w=>({...w}));
  for (const b of blocked) {
    result = result.flatMap(w=> {
      if (b.endMinute<=w.startMinute || b.startMinute>=w.endMinute) return [w];
      const segments:TimeWindow[]=[];
      if (b.startMinute>w.startMinute) segments.push({startMinute:w.startMinute,endMinute:b.startMinute});
      if (b.endMinute<w.endMinute) segments.push({startMinute:b.endMinute,endMinute:w.endMinute});
      return segments;
    });
  }
  return result.filter(w=>w.endMinute>w.startMinute).sort((a,b)=>a.startMinute-b.startMinute);
}
export function journeyWeekday(date: string): number {
  const value=new Date(`${date}T00:00:00Z`);
  return value.getUTCDay()||7;
}
