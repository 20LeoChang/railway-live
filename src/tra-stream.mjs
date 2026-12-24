const encoder = new TextEncoder();
const frameLimit = 1024 * 1024;
const maxAge = 15000;

export class PositionStream {
  latest = null;
  clients = new Set();

  subscribe() {
    let client;
    const stream = new ReadableStream({
      start: controller => {
        client = {controller, timer: null};
        this.clients.add(client);
        controller.enqueue(encoder.encode('retry: 1000\n\n'));
        if (Date.now() - this.latest?.publishedAt < maxAge) controller.enqueue(this.latest.bytes);
        client.timer = setInterval(() => this.send(client, encoder.encode(': heartbeat\n\n')), 10000);
      },
      cancel: () => this.remove(client),
    });
    return new Response(stream, {
      headers: {'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store'},
    });
  }

  remove(client) {
    this.clients.delete(client);
    clearInterval(client.timer);
  }

  send(client, bytes) {
    try {
      if (client.controller.desiredSize > 0) client.controller.enqueue(bytes);
    } catch {
      this.remove(client);
    }
  }

  async publish(request, token) {
    if (!token || request.headers.get('Authorization') !== 'Bearer ' + token) {
      return new Response(null, {status: 401});
    }
    const reader = request.body?.getReader();
    if (!reader) return new Response(null, {status: 400});
    const decoder = new TextDecoder();
    let raw = '', size = 0;
    for (;;) {
      const {value, done} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > frameLimit) {
        await reader.cancel();
        return new Response(null, {status: 413});
      }
      raw += decoder.decode(value, {stream: true});
    }
    raw += decoder.decode();
    let data;
    try { data = JSON.parse(raw); } catch { return new Response(null, {status: 400}); }
    if (data?.kind !== 'positions' || !Array.isArray(data.positions) ||
        !Number.isFinite(data.sourceAt) || !Number.isFinite(data.publishedAt) ||
        Math.abs(Date.now() - data.publishedAt) > maxAge) {
      return new Response(null, {status: 400});
    }
    if (this.latest && (data.publishedAt <= this.latest.publishedAt || data.sourceAt < this.latest.sourceAt)) {
      return new Response(null, {status: 409});
    }
    const bytes = encoder.encode('data: ' + JSON.stringify(data) + '\n\n');
    this.latest = {publishedAt: data.publishedAt, sourceAt: data.sourceAt, bytes};
    for (const client of this.clients) this.send(client, bytes);
    return new Response(null, {status: 204});
  }
}
