import type {ObjectId,Document} from 'mongodb';
import type {DiagnosticConfigurationSnapshot} from '../../../../domain/entities/diagnostic-configuration.entity.js';
export interface DiagnosticConfigurationDocument extends Document {
  _id:ObjectId;facilityId:ObjectId;serviceId:ObjectId;
  serviceCode:string;name:string;serviceType:DiagnosticConfigurationSnapshot['serviceType'];
  roomIds:ObjectId[];preparationMinutes:number;procedureMinutes:number;
  turnaroundMinutes:number;roomCapacity:number;requiresPayment:boolean;
  status:DiagnosticConfigurationSnapshot['status'];version:number;createdAt:Date;updatedAt:Date;
}
