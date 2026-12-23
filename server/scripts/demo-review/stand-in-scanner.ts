/**
 * STAND-IN, not a real virus scanner. Speaks ClamAV's protocol on its port and calls every whole file
 * clean. It scans nothing. A process of its own, so that stopping it really frees the port.
 *
 *   bun scripts/demo-review/stand-in-scanner.ts <host>      "hangs-up" on standard input: it breaks off from then on
 */
import net from 'node:net';

let hangsUp = false;
process.stdin.on('data', (line) => {
  hangsUp = line.toString().includes('hangs-up');
  console.log('changed');
});

net.createServer((socket) => {
  let last = Buffer.alloc(0);
  socket.on('error', () => {});
  socket.on('data', (chunk) => {
    if (hangsUp) return void socket.destroy();
    last = Buffer.concat([last, Buffer.from(chunk)]).subarray(-4);
    // Four zero bytes are the frame that ends a file.
    if (last.length === 4 && last.equals(Buffer.alloc(4))) socket.end('stream: OK\0');
  });
}).listen(3310, process.argv[2], () => console.log('listening'));
