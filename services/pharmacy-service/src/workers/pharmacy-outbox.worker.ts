import 'dotenv/config';
import {setTimeout as sleep} from 'node:timers/promises';
import {openBroker,rabbitUrl,confirmedPublish} from '@shms/clinical-events/rabbit';
import {PHARMACY_EXCHANGE,PHARMACY_ROUTING,PHARMACY_QUEUE,PHARMACY_QUARANTINE,encodePharmacyEvent,pharmacyEventKey} from '@shms/clinical-events/pharmacy';
import {loadConfig} from '../infrastructure/config.js';
import {connect,createIndexes} from '../infrastructure/mongo.js';
import {publishPharmacyOne} from '../infrastructure/pharmacy-outbox.js';
async function main(){const stop=new AbortController();const shutdown=()=>stop.abort();process.once('SIGINT',shutdown);process.once('SIGTERM',shutdown);
 const raw=process.env.PHARMACY_EVENT_HMAC_KEY?.trim();if(!raw){console.log('S5_OUTBOX_IDLE: event key not configured');while(!stop.signal.aborted)await sleep(5000,undefined,{signal:stop.signal}).catch(()=>{});return;}
 const key=pharmacyEventKey(raw),url=rabbitUrl(process.env),cfg=loadConfig();if([cfg.iamKey,cfg.clinicalKey,cfg.proofKey,cfg.billingKey].some(k=>k?.toLowerCase()===raw))throw Error('PHARMACY_EVENT_KEY_REUSED');const {client,db}=await connect(cfg.uri);
 try{await createIndexes(db);while(!stop.signal.aborted){let broker:Awaited<ReturnType<typeof openBroker>>|undefined;try{broker=await openBroker(url);const ch=broker.channel;let closed=false;ch.once('close',()=>{closed=true;});broker.connection.once('close',()=>{closed=true;});await ch.assertExchange(PHARMACY_EXCHANGE,'direct',{durable:true});const opts={durable:true,arguments:{'x-queue-type':'classic'}};await ch.assertQueue(PHARMACY_QUEUE,opts);await ch.bindQueue(PHARMACY_QUEUE,PHARMACY_EXCHANGE,PHARMACY_ROUTING);await ch.assertQueue(PHARMACY_QUARANTINE,opts);console.log('S5_OUTBOX_READY');while(!closed&&!stop.signal.aborted){const did=await publishPharmacyOne(db,async event=>{const e=encodePharmacyEvent(event,key);await confirmedPublish(ch,PHARMACY_EXCHANGE,PHARMACY_ROUTING,e.bytes,{messageId:event.eventId,type:event.eventType,contentType:'application/json',headers:{'x-shms-signature':e.signature}});});if(!did)await sleep(1000,undefined,{signal:stop.signal}).catch(()=>{});}}
 catch{console.error('S5_OUTBOX_RECONNECT');}finally{await broker?.connection.close().catch(()=>{});}if(!stop.signal.aborted)await sleep(3000,undefined,{signal:stop.signal}).catch(()=>{});}}
 finally{await client.close();}}
main().catch(e=>{console.error('S5_OUTBOX_START_FAILED',e instanceof Error?e.name:'Unknown');process.exitCode=1;});
