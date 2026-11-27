import type {ObjectId,Document} from 'mongodb';
import type {ResultStatus,DiagnosticType} from '../../../../domain/value-objects/diagnostic-status.vo.js';
import type {ResultContent} from '../../../../domain/value-objects/result-content.vo.js';
export interface DiagnosticResultDocument extends Document {
  _id:ObjectId;facilityId:ObjectId;taskId:ObjectId;orderId:ObjectId;
  orderItemId:string;visitId:ObjectId;patientId:ObjectId;status:ResultStatus;
  contentDraft:ResultContent;attachmentIds:ObjectId[];criticalFlag:boolean;
  latestVersionId:ObjectId|null;releasedAt:Date|null;releasedBy:ObjectId|null;
  doctorAcknowledgedAt:Date|null;doctorAcknowledgedBy:ObjectId|null;
  version:number;createdAt:Date;updatedAt:Date;
}
export interface ResultVersionDocument extends Document {
  _id:ObjectId;facilityId:ObjectId;resultId:ObjectId;versionNumber:number;
  resultType:DiagnosticType;content:ResultContent;attachmentIds:ObjectId[];
  finalizedBy:ObjectId;finalizedAt:Date;releasedBy:ObjectId|null;
  releasedAt:Date|null;amendmentOfVersionId:ObjectId|null;
  amendmentReason:string|null;contentHash:string;createdAt:Date;
}
