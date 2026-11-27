import type {Actor} from '../dto/actor.dto.js';
import { identifier } from '../../domain/policies.js';
import { configInput, shiftInput } from '../validation/configuration.input.js';
import { fail } from '../../domain/errors.js';
import type { CatalogDirectoryPort, StaffDirectoryPort } from '../ports/directory.port.js';
import type { ConfigurationRepository } from '../ports/repositories.js';
/** Application orchestrates external verification and persistence through ports only. */
export class ConfigurationUseCases {
  constructor(private readonly repo:ConfigurationRepository,
    private readonly catalog:CatalogDirectoryPort,private readonly staff:StaffDirectoryPort){}
  list(actor:Actor){return this.repo.listConfigs(actor);}
  shifts(actor:Actor){return this.repo.listShifts(actor);}
  async configure(actor:Actor,token:string,serviceId:unknown,raw:unknown){
    const id=identifier(serviceId,'serviceId'),input=configInput(raw);
    const service=await this.catalog.service(token,id);
    if(service.id!==id||service.facilityId!==actor.facilityId||service.status!=='ACTIVE'||!['LAB','IMAGING'].includes(service.serviceType))
      fail('INVALID_REFERENCE','Dịch vụ CLS không hoạt động tại cơ sở',409);
    // Do not trust room references from the browser; check each S2 resource.
    for(const roomId of input.roomIds){
      const room=await this.catalog.room(token,roomId);
      if(room.id!==roomId||room.facilityId!==actor.facilityId||room.status!=='ACTIVE'||room.roomType!==service.serviceType)
        fail('INVALID_REFERENCE','Phòng phải ACTIVE, cùng cơ sở và đúng loại CLS',409);
    }
    return this.repo.saveConfig(actor,service,input);
  }
  async addShift(actor:Actor,token:string,raw:unknown){
    const input=shiftInput(raw);
    const room=await this.catalog.room(token,input.roomId);
    if(room.facilityId!==actor.facilityId||room.status!=='ACTIVE'||!['LAB','IMAGING'].includes(room.roomType))
      fail('INVALID_REFERENCE','Phòng không hợp lệ',409);
    const staff=await this.staff.verify(token,actor,input.staffId,input.role);
    if(staff.id!==input.staffId||staff.facilityId!==actor.facilityId||staff.status!=='ACTIVE'||staff.jobType!==input.role)
      fail('STAFF_NOT_ELIGIBLE','Nhân viên không ACTIVE hoặc sai loại công việc',409);
    return this.repo.addShift(actor,input);
  }
}
