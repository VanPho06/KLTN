import 'dotenv/config';
import {loadConfig} from './infrastructure/config.js';
import {connect,createIndexes,MongoPharmacy} from './infrastructure/mongo.js';
import {HttpPrescriptionProof} from './infrastructure/s3-proof.js';
import {HttpDispensingBridge} from './infrastructure/dispensing-bridge.js';
import {HttpIam} from './infrastructure/iam.js';
import {createApp} from './presentation/app.js';
async function main(){const cfg=loadConfig();const {client,db}=await connect(cfg.uri);try{await createIndexes(db);const pharmacy=new MongoPharmacy(client,db);const bridge=cfg.proofKey&&cfg.proofOrigin&&cfg.billingKey&&cfg.billingOrigin?new HttpDispensingBridge(cfg.proofOrigin,cfg.proofKey,cfg.billingOrigin,cfg.billingKey):undefined;const app=createApp(new HttpIam(cfg.iam,cfg.iamKey),pharmacy,cfg.clinicalKey,cfg.proofKey&&cfg.proofOrigin?new HttpPrescriptionProof(cfg.proofOrigin,cfg.proofKey):undefined,bridge);let syncing=false;const timer=bridge?setInterval(()=>{if(syncing)return;syncing=true;void pharmacy.syncPendingDispenses(bridge).catch(()=>console.error('S5_SYNC_FAILED')).finally(()=>{syncing=false;});},15000):undefined;timer?.unref();const server=app.listen(cfg.port,'127.0.0.1',()=>console.log('S5_READY',`http://127.0.0.1:${cfg.port}`));server.on('error',async()=>{if(timer)clearInterval(timer);await client.close();process.exitCode=1;});let closing=false;const stop=()=>{if(closing)return;closing=true;if(timer)clearInterval(timer);server.close(()=>{void client.close();});};process.once('SIGINT',stop);process.once('SIGTERM',stop);}catch(e){await client.close();throw e;}}
main().catch(e=>{console.error('S5_START_FAILED',e instanceof Error?e.message:'Unknown');process.exitCode=1;});
