import {readFile} from 'node:fs/promises';
import {setPriority} from 'node:os';
import {Worker} from 'node:worker_threads';

const origin = new URL(process.env.TRA_ORIGIN ?? 'http://localhost:8787');
const token = process.env.TRA_POSITION_TOKEN;
if (!token) throw new Error('TRA_POSITION_TOKEN is required');
if (origin.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(origin.hostname)) {
  throw new Error('TRA_ORIGIN must use HTTPS');
}
setPriority(0, 10);

const worker = new Worker(new URL('./tra-thread.mjs', import.meta.url));
const network = JSON.parse(await readFile(new URL('../public/tra-beta/network.json', import.meta.url)));
worker.postMessage({kind: 'network', data: network});
let publishing = false;
worker.on('message', async frame => {
  if (frame.kind === 'error') {
    console.error(frame.error);
    return;
  }
  if (frame.kind !== 'positions' || publishing) return;
  publishing = true;
  try {
    const response = await fetch(new URL('/api/tra-positions', origin), {
      method: 'POST',
      headers: {Authorization: 'Bearer ' + token, 'Content-Type': 'application/json'},
      body: JSON.stringify({...frame, publishedAt: Date.now()}),
      signal: AbortSignal.timeout(2500),
    });
    if (!response.ok) throw new Error('Position upload HTTP ' + response.status);
  } catch (error) {
    console.error(error.message);
  } finally {
    publishing = false;
  }
});

async function get(path) {
  const response = await fetch(new URL(path, origin), {signal: AbortSignal.timeout(10000)});
  if (!response.ok) throw new Error(path + ' HTTP ' + response.status);
  return response.json();
}

let revision;
async function refresh() {
  try {
    const feed = await get('/api/tra-snapshot');
    if (feed.scheduleRevision !== revision || revision === undefined) {
      const timetable = await get('/api/tra-timetable');
      if (timetable.scheduleRevision !== feed.scheduleRevision) return;
      worker.postMessage({kind: 'bundle', schedules: timetable.schedules, data: feed});
      revision = feed.scheduleRevision;
    } else {
      worker.postMessage({kind: 'feed', data: feed});
    }
  } catch (error) {
    console.error(error.message);
  } finally {
    setTimeout(refresh, 5000);
  }
}
await refresh();
