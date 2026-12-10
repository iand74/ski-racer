import { createRequire } from 'module';
const require = createRequire(process.cwd() + '/');
const { Aedes } = require('aedes');
const { WebSocketServer, createWebSocketStream } = require('ws');
const aedes = await Aedes.createBroker();
const wss = new WebSocketServer({ port: +(process.argv[2] || 8888) });
wss.on('connection', ws => aedes.handle(createWebSocketStream(ws)));
console.log('broker on', process.argv[2] || 8888);
