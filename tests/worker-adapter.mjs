import {parentPort} from 'node:worker_threads';
globalThis.postMessage=x=>parentPort.postMessage(x);
globalThis.onmessage=null;
await import('../public/tra-beta/simulation-worker.mjs');
parentPort.on('message',data=>globalThis.onmessage({data}));
