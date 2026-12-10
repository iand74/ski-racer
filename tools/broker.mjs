import { createRequire } from 'module';
const require = createRequire('/home/claude/build/');
const { Aedes } = require('aedes');
const { WebSocketServer, createWebSocketStream } = require('ws');
const aedes = await Aedes.createBroker();
const wss = new WebSocketServer({ port: 8888 });
wss.on('connection', ws => aedes.handle(createWebSocketStream(ws)));
console.log('broker on 8888');
