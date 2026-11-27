import 'dotenv/config';
import {initializeStorage} from '../../infrastructure/database/mongodb/storage.js';
import {close} from '../../infrastructure/database/mongodb/connection.js';
initializeStorage().catch(e=>{console.error('S4_INDEXES_FAILED',e instanceof Error?e.name:'Unknown');process.exitCode=1;}).finally(close);
