import {ConfigurationUseCases} from '../application/usecases/configuration.use-cases.js';
import {DiagnosticsDashboardUseCase} from '../application/usecases/diagnostics-dashboard.use-case.js';
import {MongoDiagnosticsDashboardRepository} from '../infrastructure/database/mongodb/repositories/mongo-diagnostics-dashboard.repository.js';
import {DiagnosticOrderUseCases} from '../application/usecases/order.use-cases.js';
import {DiagnosticTaskUseCases} from '../application/usecases/task.use-cases.js';
import {DiagnosticResultUseCases} from '../application/usecases/result.use-cases.js';
import {ConfirmBillingPaymentUseCase} from '../application/usecases/billing.use-case.js';
import {ReadDiagnosticEvidenceUseCase} from '../application/usecases/evidence.use-case.js';
import type {ConfigurationRepository,DiagnosticOrderRepository,DiagnosticTaskRepository,DiagnosticResultRepository} from '../application/ports/repositories.js';
import {HttpIamAuthorizationAdapter} from '../infrastructure/clients/http-iam-authorization.adapter.js';
import {HttpCatalogAdapter} from '../infrastructure/clients/http-catalog.adapter.js';
import {HttpStaffDirectoryAdapter} from '../infrastructure/clients/http-staff-directory.adapter.js';
import * as configs from '../infrastructure/database/mongodb/repositories/mongo-configuration.repository.js';
import * as orders from '../infrastructure/database/mongodb/repositories/mongo-order.repository.js';
import * as tasks from '../infrastructure/database/mongodb/repositories/mongo-task.repository.js';
import * as results from '../infrastructure/database/mongodb/repositories/mongo-result.repository.js';
import {cancelDiagnosticTask} from '../infrastructure/database/mongodb/repositories/mongo-diagnostic-cancellation.repository.js';
import {confirmPayment} from '../infrastructure/database/mongodb/repositories/mongo-billing.repository.js';
import {aiResources} from '../infrastructure/database/mongodb/repositories/mongo-ai.repository.js';
import {upload,download,downloadForTask} from '../infrastructure/storage/gridfs-attachments.repository.js';
import {db} from '../infrastructure/database/mongodb/connection.js';
import type {Actor} from '../application/dto/actor.dto.js';
export function createContainer(){
 const key=process.env.IAM_S4_SHARED_KEY??'';
 if(!/^[a-f0-9]{64}$/i.test(key))throw new Error('IAM_S4_SHARED_KEY_INVALID');
 const base=process.env.IAM_BASE_URL??'http://127.0.0.1:3001';
 const configRepo:ConfigurationRepository={
  listConfigs:configs.listConfigs,saveConfig:configs.saveConfig,listShifts:configs.listShifts,
  addShift:configs.addShift,isOnShift:configs.isOnShift,configFor:configs.configFor};
 const orderRepo:DiagnosticOrderRepository={receiveOrder:orders.receiveOrder,listOrders:orders.listOrders,orderDetail:orders.orderDetail};
 const taskRepo:DiagnosticTaskRepository={listTasks:tasks.listTasks,taskDetail:tasks.taskDetail,getTask:tasks.getTask,
  accept:tasks.accept,start:tasks.startTask};
 const resultRepo:DiagnosticResultRepository={saveDraft:results.saveDraft,finalize:results.finalize,release:results.release,
  amend:results.amend,doctorRead:results.doctorRead,doctorProgress:results.doctorProgress,acknowledge:results.acknowledge};
 return {
  auth:new HttpIamAuthorizationAdapter(base,key),
  dashboard:new DiagnosticsDashboardUseCase(new MongoDiagnosticsDashboardRepository()),
  configs:new ConfigurationUseCases(configRepo,new HttpCatalogAdapter(process.env.ACCESS_BASE_URL??'http://127.0.0.1:3002'),new HttpStaffDirectoryAdapter(base,key)),
  orders:new DiagnosticOrderUseCases(orderRepo),
  tasks:new DiagnosticTaskUseCases(taskRepo,configRepo),
  results:new DiagnosticResultUseCases(resultRepo,taskRepo),
  billing:new ConfirmBillingPaymentUseCase({confirmPayment}),
  evidence:new ReadDiagnosticEvidenceUseCase({read:aiResources}),
  files:{upload,download,downloadForTask},
  cancelDiagnosticTask,
  isReady:async()=>{await db().command({ping:1});return true;},
 };
}
export type Container=ReturnType<typeof createContainer>;
// SHMS Clinical Workspace B patch: 1ef178b997e526948b453e57febb5fc961d5dd8b
