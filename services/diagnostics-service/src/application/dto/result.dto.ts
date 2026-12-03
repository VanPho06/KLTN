import type { ResultContent } from '../../domain/value-objects/result-content.vo.js';
export interface DraftResultInput {
  expectedVersion:number;expectedResultVersion?:number|null;content:ResultContent;
  criticalFlag:boolean;attachmentIds:string[];
}
