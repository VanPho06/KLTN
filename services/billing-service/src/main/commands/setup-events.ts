import 'dotenv/config';
import { openBroker, rabbitUrl } from '@shms/clinical-events/rabbit';
import { setup } from '../../infrastructure/messaging/rabbit.adapter.js';
const b = await openBroker(rabbitUrl(process.env));
try {
    await setup(b);
    console.log('S6_EVENTS_READY');
}
finally {
    await b.connection.close();
}
