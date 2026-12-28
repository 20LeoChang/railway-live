// The live position stream. A browser gives up on an EventSource for good when a reconnection is
// answered with an error, as during a deployment, and a connection can also go silent after the
// computer sleeps. Either way it is opened again here, less often the longer nothing arrives.
const QUIET = 20000, SLOWEST = 60000, CLOSED = 2;

export function openLive(url, receive, lost, {Source = EventSource, now = Date.now} = {}) {
 let source = null, last = 0, wait = QUIET;
 function connect() {
  source?.close();
  last = now();
  source = new Source(url);
  source.onmessage = event => {
   // An old frame is refused, and does not count as a sign of life.
   if (receive(event) === false) return;
   last = now();
   wait = QUIET;
  };
  source.onerror = lost;
 }
 function check() {
  const quiet = now() - last;
  if (quiet < (source.readyState === CLOSED ? wait / 4 : wait)) return;
  wait = Math.min(SLOWEST, wait * 2);
  connect();
 }
 // The page is looked at again, or the network is back: do not wait for the next check.
 function wake() {
  if (now() - last < 5000 && source.readyState !== CLOSED) return;
  wait = QUIET;
  connect();
 }
 connect();
 return {check, wake};
}
