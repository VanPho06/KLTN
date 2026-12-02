import type { ClinicalRecordDocument } from './models/clinical-record.model.js';
import type { ClinicalContext } from '../../../application/ports/clinical-context.port.js';
import { roomWorkflowBlocker } from '../../../domain/clinical-room-workflow.js';
import { ClinicalError } from '../../../application/errors/clinical.error.js';
export function assertRoomWorkflowWritable(r:ClinicalRecordDocument,c:ClinicalContext){
  const blocker=roomWorkflowBlocker(r.roomWorkflow,c.visit.version);
  if(blocker)throw new ClinicalError('VERSION_CONFLICT',blocker==='ROOM_WORKFLOW_PENDING'?'Thao tác tạm dừng/khám tiếp chưa xác định kết quả. Thử lại đúng yêu cầu cũ.':'Ngữ cảnh tạm dừng đã thay đổi; tải lại lượt khám.');
}
