import {identifier,object,keys,text,isoUtc} from '../../domain/policies.js';
import type {BillingRepository} from '../ports/repositories.js';
export class ConfirmBillingPaymentUseCase{
  constructor(private readonly repo:BillingRepository){}
  execute(raw:unknown){const b=object(raw);keys(b,['facilityId','orderId','orderItemId','paymentId','confirmedAt']);
    return this.repo.confirmPayment({facilityId:identifier(b.facilityId,'facilityId'),orderId:identifier(b.orderId,'orderId'),
      orderItemId:text(b.orderItemId,'orderItemId',80),paymentId:text(b.paymentId,'paymentId',100),confirmedAt:isoUtc(b.confirmedAt,'confirmedAt')});}
}
