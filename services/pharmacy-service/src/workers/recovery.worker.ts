import 'dotenv/config';
import {setTimeout as sleep} from 'node:timers/promises';
import {loadConfig} from '../infrastructure/config.js';
import {connect,createIndexes,MongoPharmacy} from '../infrastructure/mongo.js';
import {HttpDispensingBridge} from '../infrastructure/dispensing-bridge.js';
async function main(){
 const cfg=loadConfig(),stop=new AbortController();const shutdown=()=>stop.abort();process.once('SIGINT',shutdown);process.once('SIGTERM',shutdown);
 const bridge=cfg.proofKey&&cfg.proofOrigin&&cfg.billingKey&&cfg.billingOrigin?new HttpDispensingBridge(cfg.proofOrigin,cfg.proofKey,cfg.billingOrigin,cfg.billingKey):undefined;
 // Optional integration must not terminate concurrently -k for a foundation-only dev configuration.
 if(!bridge){console.log('S5_RECOVERY_IDLE: dispensing bridge not configured');while(!stop.signal.aborted)await sleep(15000,undefined,{signal:stop.signal}).catch(()=>{});return;}
 const {client,db}=await connect(cfg.uri);try{await createIndexes(db);const svc=new MongoPharmacy(client,db);console.log('S5_RECOVERY_READY');
  while(!stop.signal.aborted){
   try{await svc.recoverReservationFences(bridge);}catch{console.error('S5_RESERVATION_FENCE_RECOVERY_FAILED');}
   try{await svc.recoverPendingBilling(bridge);}catch{console.error('S5_BILLING_RECOVERY_FAILED');}
   if(!stop.signal.aborted)try{await svc.syncPendingDispenses(bridge);}catch{console.error('S5_DISPENSE_SYNC_FAILED');}
   if(!stop.signal.aborted)await sleep(15000,undefined,{signal:stop.signal}).catch(()=>{});
  }
 }finally{await client.close();}
}
main().catch(e=>{console.error('S5_RECOVERY_START_FAILED',e instanceof Error?e.name:'Unknown');process.exitCode=1;});
