/** Starts the web app where only this container reaches it, and the front door before it. */
import { frontDoor } from './front-door.mjs';

const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOSTNAME ?? '0.0.0.0';
const inside = port + 1;

process.env.PORT = String(inside);
process.env.HOSTNAME = '127.0.0.1';
await import('../server.js');

const door = frontDoor({ server: process.env.BACKEND_URL?.trim() || 'http://localhost:4000', web: `http://127.0.0.1:${inside}` });
door.listen(port, host, () => console.log(`The web app answers on port ${port}`));
