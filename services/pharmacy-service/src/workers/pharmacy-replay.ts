import 'dotenv/config';
import {loadConfig} from '../infrastructure/config.js';
import {connect} from '../infrastructure/mongo.js';
import {replayPharmacyEvent} from '../infrastructure/pharmacy-outbox.js';
async function main(){const [facilityId,eventId,confirm]=process.argv.slice(2);if(!facilityId||!eventId||confirm!=='--confirm'||process.argv.length!==5||process.env.NODE_ENV==='production')throw Error('Usage: events:replay <facilityId> <eventId> --confirm (local only)');const {client,db}=await connect(loadConfig().uri);try{if(!await replayPharmacyEvent(db,facilityId,eventId))throw Error('EVENT_NOT_REPLAYABLE');console.log('S5_EVENT_REQUEUED');}finally{await client.close();}}
main().catch(e=>{console.error('S5_REPLAY_FAILED',e instanceof Error?e.message:'Unknown');process.exitCode=1;});
