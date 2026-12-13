import {sameScope,missing} from '../../domain/patient-history.policy.js';
import type {HistoryRequest,PatientHistoryDirectory,PatientHistoryRepository} from '../ports/patient-history.port.js';
export class PatientHistoryUseCase {
 constructor(private readonly directory:PatientHistoryDirectory,private readonly repository:PatientHistoryRepository){}
 async execute(token:string,request:HistoryRequest){
  const scope=await this.directory.context(token);
  const result=await this.repository.read(scope,request);
  // Recheck after reading, including file reads. Never send the response if account/profile changed.
  const current=await this.directory.context(token);
  if(!sameScope(scope,current))throw missing();
  return result;
 }
}
