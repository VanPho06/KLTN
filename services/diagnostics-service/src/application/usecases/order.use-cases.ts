import type {DiagnosticOrderIssuedData} from '../dto/diagnostic-order-issued.dto.js';
import type {Actor} from '../dto/actor.dto.js';
import {identifier} from '../../domain/policies.js';
import type {DiagnosticOrderRepository} from '../ports/repositories.js';
/** The Rabbit adapter verifies HMAC and event contract before invoking this use case. */
export class DiagnosticOrderUseCases{
  constructor(private readonly repo:DiagnosticOrderRepository){}
  receiveIssued(event:DiagnosticOrderIssuedData){return this.repo.receiveOrder(event);}
  list(actor:Actor,query:Record<string,unknown>){return this.repo.listOrders(actor,query);}
  detail(actor:Actor,id:unknown){return this.repo.orderDetail(actor,identifier(id,'orderId'));}
}
