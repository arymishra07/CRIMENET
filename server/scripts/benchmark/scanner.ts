/**
 * STAND-IN, not a real virus scanner. As the one of the demo, but it also "finds" files that hold a harmless
 * marker, so that the way of a flagged file can be tried without a real sample.
 *
 *   bun scripts/benchmark/scanner.ts <host>      reads on standard input: says-clean, hangs-up
 */
import net from 'node:net';

export const MARKER = 'BENCHMARK-MARKER-THAT-THE-STAND-IN-FLAGS';

if (import.meta.main) {
  let hangsUp = false;
  process.stdin.on('data', (line) => {
    hangsUp = line.toString().includes('hangs-up');
    console.log('changed');
  });
  net.createServer((socket) => {
    let seen = Buffer.alloc(0);
    socket.on('error', () => {});
    socket.on('data', (chunk) => {
      if (hangsUp) return void socket.destroy();
      seen = Buffer.concat([seen, Buffer.from(chunk)]);
      // Four zero bytes are the frame that ends a file.
      if (seen.length > 4 && seen.subarray(-4).equals(Buffer.alloc(4))) socket.end(seen.includes(MARKER) ? 'stream: Benchmark.Marker FOUND\0' : 'stream: OK\0');
    });
  }).listen(3310, process.argv[2], () => console.log('listening'));
}
