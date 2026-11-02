import { setTimeout as delay } from 'node:timers/promises';
export function stopSignal() {
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once('SIGINT', stop); process.once('SIGTERM', stop);
  return { signal: controller.signal, cleanup() { process.off('SIGINT', stop); process.off('SIGTERM', stop); } };
}
export async function pause(ms: number, signal: AbortSignal) { try { await delay(ms, undefined, { signal }); } catch { if (!signal.aborted) throw new Error('WORKER_WAIT_FAILED'); } }
export function requiredMongoUri(env: NodeJS.ProcessEnv): string {
  if (!env.MONGODB_URI) throw new Error('Thiếu MONGODB_URI'); return env.MONGODB_URI;
}
