import assert from 'node:assert/strict';
import {PositionStream} from '../src/tra-stream.mjs';

const channel = new PositionStream();
const decoder = new TextDecoder();
const token = 'local-test';
const position = {kind: 'positions', sourceAt: Date.now(), publishedAt: Date.now(), positions: []};
const upload = (frame, bearer = token) => channel.publish(new Request('https://example.test/api/tra-positions', {
  method: 'POST', headers: {Authorization: 'Bearer ' + bearer}, body: JSON.stringify(frame),
}), token);
const connect = async () => {
  const response = channel.subscribe();
  assert.equal(response.headers.get('Content-Type'), 'text/event-stream');
  const reader = response.body.getReader();
  assert.equal(decoder.decode((await reader.read()).value), 'retry: 1000\n\n');
  return reader;
};
const readFrame = async reader => {
  const chunk = decoder.decode((await reader.read()).value);
  assert.match(chunk, /^data: /);
  return JSON.parse(chunk.slice(6));
};
const first = await connect();
try {
  assert.equal((await upload(position, 'invalid')).status, 401);
  assert.equal((await upload(position)).status, 204);
  assert.deepEqual(await readFrame(first), position);
  assert.equal((await upload(position)).status, 409);
  assert.equal((await upload({...position, sourceAt: position.sourceAt - 1000, publishedAt: position.publishedAt + 1})).status, 409);
} finally {
  await first.cancel();
}
const second = await connect();
try {
  assert.deepEqual(await readFrame(second), position);
  const later = {...position, publishedAt: position.publishedAt + 1000};
  assert.equal((await upload(later)).status, 204);
  assert.deepEqual(await readFrame(second), later);
} finally {
  await second.cancel();
}
assert.equal(channel.clients.size, 0);
console.log('PASS TRA SSE authentication, stale rejection, reconnect, and live delivery');
