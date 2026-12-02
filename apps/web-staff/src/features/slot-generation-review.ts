import type { DoctorSchedule, SlotPreview } from './scheduling-api';

export function matchesPreview(p: SlotPreview | undefined, s: DoctorSchedule | undefined, from: string, to: string): p is SlotPreview {
  return !!p && !!s && p.previewOnly === true && p.scheduleId === s.id && p.scheduleVersion === s.version && p.fromDate === from && p.toDate === to &&
    Array.isArray(p.slots) && p.slots.every(x=>['NEW','EXISTING','CONFLICT'].includes(x.state)) &&
    Number.isSafeInteger(p.skippedPastCount) && p.skippedPastCount >= 0 && p.newCount === p.slots.filter(x=>x.state==='NEW').length && p.existingCount === p.slots.filter(x=>x.state==='EXISTING').length &&
    p.conflictCount === p.slots.filter(x=>x.state==='CONFLICT').length && p.newCount+p.existingCount+p.conflictCount+p.skippedPastCount === p.totalCandidateCount &&
    p.newCapacity === p.slots.reduce((sum,x)=>sum+(x.state==='NEW'?x.capacity:0),0);
}

export function previewCanGenerate(p: SlotPreview) { return p.slots.length > 0 && p.conflictCount === 0; }
