export const RECORD_STATUSES = ['DRAFT','IN_PROGRESS','SIGNED','AMENDED'] as const;
export type RecordStatus = typeof RECORD_STATUSES[number];
export const DRAFT_FIELDS = ['chiefComplaint','history','examination','assessment','plan','followUp'] as const;
export type DraftContent = Record<typeof DRAFT_FIELDS[number], string>;
export function emptyDraft(): DraftContent {
  return {chiefComplaint:'',history:'',examination:'',assessment:'',plan:'',followUp:''};
}
export function canEditDraft(status: RecordStatus): boolean { return status === 'DRAFT' || status === 'IN_PROGRESS'; }
export function canOpenDraft(visitStatus: string): boolean { return visitStatus === 'IN_EXAMINATION'; }
