import 'dotenv/config';
import { openBroker, rabbitUrl, setupTopology } from '@shms/clinical-events/rabbit';
async function main() {
  const broker = await openBroker(rabbitUrl(process.env));
  try { await setupTopology(broker.channel); console.log('CLINICAL_EVENT_TOPOLOGY_READY'); }
  finally { await broker.connection.close().catch(() => {}); }
}
main().catch(() => { console.error('CLINICAL_TOPOLOGY_FAILED: kiểm tra kết nối, quyền và kiểu queue; không xóa queue để né lỗi'); process.exitCode = 1; });
