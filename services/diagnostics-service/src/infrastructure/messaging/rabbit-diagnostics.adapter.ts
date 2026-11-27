import {decodeDiagnosticEvent,readDiagnosticKey} from '@shms/diagnostic-events';
import {DIAGNOSTIC_QUEUE,DIAGNOSTIC_QUARANTINE,setupDiagnosticTopology} from '@shms/diagnostic-events/rabbit';
import {RESULT_EVENT_EXCHANGE,RESULT_EVENT_QUEUE,RESULT_EVENT_QUARANTINE,RESULT_EVENT_TYPE,RESULT_ACK_TYPE,resultEventBytes,signResultBytes,type DiagnosticResultEvent} from '@shms/diagnostic-events/result';
import {confirmedPublish,type openBroker} from '@shms/clinical-events/rabbit';
import type {OutboxPublisher} from '../../application/ports/outbox.port.js';
import type {DiagnosticOrderUseCases} from '../../application/usecases/order.use-cases.js';
type Broker=Awaited<ReturnType<typeof openBroker>>;
export async function setupDiagnosticsTopology(b:Broker){
 await setupDiagnosticTopology(b.channel);
 await b.channel.assertExchange(RESULT_EVENT_EXCHANGE,'direct',{durable:true});
 await b.channel.assertQueue(RESULT_EVENT_QUEUE,{durable:true,arguments:{'x-queue-type':'classic'}});
 await b.channel.bindQueue(RESULT_EVENT_QUEUE,RESULT_EVENT_EXCHANGE,RESULT_EVENT_TYPE);
 await b.channel.bindQueue(RESULT_EVENT_QUEUE,RESULT_EVENT_EXCHANGE,RESULT_ACK_TYPE);
 await b.channel.assertQueue(RESULT_EVENT_QUARANTINE,{durable:true,arguments:{'x-queue-type':'classic'}});
 console.log('S4_EVENT_TOPOLOGY_READY');
}
export class RabbitResultPublisher implements OutboxPublisher{
 constructor(private readonly broker:Broker,private readonly key:string){}
 async publish(unknownEvent:unknown){
  // Validate DB outbox contents against the signed contract at the transport boundary.
  const event=unknownEvent as DiagnosticResultEvent;
  const bytes=resultEventBytes(event);
  await confirmedPublish(this.broker.channel,RESULT_EVENT_EXCHANGE,event.eventType,bytes,{
   contentType:'application/json',contentEncoding:'utf-8',messageId:event.eventId,
   type:event.eventType,appId:'diagnostics-service',correlationId:event.correlationId,
   headers:{'x-shms-signature':signResultBytes(bytes,this.key)}
  });
 }
}
export async function consumeOrders(b:Broker,useCases:DiagnosticOrderUseCases){
 const key=readDiagnosticKey(process.env.DIAGNOSTIC_EVENT_HMAC_KEY);
 await b.channel.checkQueue(DIAGNOSTIC_QUEUE);await b.channel.prefetch(1);
 console.log('S4_DIAGNOSTIC_INBOX_READY');
 await b.channel.consume(DIAGNOSTIC_QUEUE,async message=>{
  if(!message)return;
  try{
   const event=decodeDiagnosticEvent(message.content,message.properties.headers?.['x-shms-signature'],key);
   await useCases.receiveIssued(event);
   b.channel.ack(message);
   console.log('S4_ORDER_EVENT_PROCESSED',{orderId:event.payload.orderId});
  }catch(e){
   const invalid=e instanceof Error&&(e.name==='InvalidDiagnosticEvent'||/CONTRACT|SIGNATURE|ENCODING|SIZE|ORDER_HASH_MISMATCH/.test(e.message));
   if(invalid){
    try{await confirmedPublish(b.channel,'',DIAGNOSTIC_QUARANTINE,message.content,{contentType:'application/json',headers:{'x-s4-error':'INVALID_EVENT'}});
     b.channel.ack(message);}catch{b.channel.nack(message,false,true);}
   }else{b.channel.nack(message,false,true);await new Promise(r=>setTimeout(r,1500));}
   console.error('S4_INBOX_ERROR',{reason:invalid?'INVALID_EVENT':'TRANSIENT'});
  }
 },{noAck:false});
}
