import 'dotenv/config';
import {openBroker,rabbitUrl} from '@shms/clinical-events/rabbit';
import {setupDiagnosticsTopology} from '../../infrastructure/messaging/rabbit-diagnostics.adapter.js';
async function main(){const b=await openBroker(rabbitUrl(process.env));try{await setupDiagnosticsTopology(b);}finally{await b.connection.close();}}
main().catch(e=>{console.error('S4_TOPOLOGY_FAILED',e instanceof Error?e.name:'Unknown');process.exitCode=1;});
