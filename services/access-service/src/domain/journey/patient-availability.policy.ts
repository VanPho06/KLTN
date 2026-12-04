/** Patient-time policy only. Never changes appointment status, slot capacity or resource occupancy. */
export interface CompletionProof {
  appointmentStatus: string; visitStatus: string; queueStatus: string;
  sameBinding: boolean; queueActive: boolean; queueServing: boolean;
  checkedInAt: number; inServiceAt: number; signedAt: number; completedAt: number;
}
export interface BusyInterval {start: number; end: number}
export interface PatientAvailabilityEvidence {
  schemaVersion: 'shms.ai.patient-availability.v1';
  facilityId: string; visitId: string; patientId: string; serviceDate: string;
  capturedAt: string; busyIntervals: BusyInterval[]; complete: true;
}
/** Only a proven completed service may release planned PATIENT time, for FUTURE bookings. */
export function releasedForFuture(p: CompletionProof, now: number): boolean {
  return ['CHECKED_IN','COMPLETED'].includes(p.appointmentStatus) &&
    ['CLINICALLY_COMPLETED','CLOSED'].includes(p.visitStatus) &&
    p.queueStatus==='DONE' && p.sameBinding===true && p.queueActive===false && p.queueServing===false &&
    [p.checkedInAt,p.inServiceAt,p.signedAt,p.completedAt,now].every(Number.isFinite) &&
    p.checkedInAt<=p.inServiceAt && p.inServiceAt<=p.signedAt && p.inServiceAt<=p.completedAt &&
    Math.max(p.signedAt,p.completedAt)<=now;
}
export function overlapsPatientTime(a: BusyInterval,b: BusyInterval): boolean {
  return a.start<b.end && b.start<a.end;
}
/** Clip to day and conservatively round fractional minutes outwards. Merge overlapping/adjacent intervals. */
export function minuteBusyIntervals(rows: readonly BusyInterval[], dayStart: number): BusyInterval[] {
  if(!Number.isFinite(dayStart))throw new Error('PATIENT_AVAILABILITY_INVALID_DAY');
  const sorted:BusyInterval[]=[];
  for(const r of rows){
    if(!Number.isFinite(r.start)||!Number.isFinite(r.end)||r.start>=r.end)throw new Error('PATIENT_AVAILABILITY_INVALID_INTERVAL');
    const start=Math.max(0,Math.floor((r.start-dayStart)/60000)),end=Math.min(1440,Math.ceil((r.end-dayStart)/60000));
    if(start<end)sorted.push({start,end});
  }
  sorted.sort((a,b)=>a.start-b.start||a.end-b.end);
  const out:BusyInterval[]=[];
  for(const r of sorted){const prev=out[out.length-1];if(prev&&r.start<=prev.end)prev.end=Math.max(prev.end,r.end);else out.push({...r});}
  if(out.length>100)throw new Error('PATIENT_AVAILABILITY_LIMIT');
  return out;
}
