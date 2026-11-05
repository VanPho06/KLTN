import 'dotenv/config';
import { openBroker, rabbitUrl, EXCHANGE } from '@shms/clinical-events/rabbit';
import { JOURNEY_QUEUE,JOURNEY_QUARANTINE,JOURNEY_ROUTING_KEY } from '@shms/clinical-events/journey';
async function main(){
  const b=await openBroker(rabbitUrl(process.env));
  try{
    await b.channel.checkExchange(EXCHANGE);
    await b.channel.assertQueue(JOURNEY_QUEUE,{durable:true,autoDelete:false,exclusive:false,arguments:{'x-queue-type':'classic'}});
    await b.channel.bindQueue(JOURNEY_QUEUE,EXCHANGE,JOURNEY_ROUTING_KEY);
    await b.channel.assertQueue(JOURNEY_QUARANTINE,{durable:true,autoDelete:false,exclusive:false,arguments:{'x-queue-type':'classic'}});
    console.log('JOURNEY_EVENT_TOPOLOGY_READY');
  }finally{await b.connection.close().catch(()=>{});}
}
main().catch((error: unknown) => {
  console.error('JOURNEY_EVENT_TOPOLOGY_FAILED', {
    name: error instanceof Error ? error.name : 'UnknownError',
    code:
      error && typeof error === 'object' && 'code' in error
        ? error.code
        : undefined,
    replyCode:
      error && typeof error === 'object' && 'replyCode' in error
        ? error.replyCode
        : undefined,
  });

  process.exitCode = 1;
});