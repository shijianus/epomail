import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createServer, get } from 'node:http';
import { connect } from 'node:net';
import test from 'node:test';
import { launchForLoopbackOrigin } from './isolated-chromium.mjs';

test('an idle proxy connection may reset without disabling origin restrictions or later requests', async () => {
  const local = createServer((_request, response) => response.end('fixture'));
  await new Promise(resolve => local.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${local.address().port}`;
  const fake = new EventEmitter();
  fake.newContext = async () => ({});
  let proxy;
  try {
    await launchForLoopbackOrigin({ launch: async options => { proxy = new URL(options.proxy.server); return fake; } }, origin);
    await new Promise((resolve, reject) => {
      const socket = connect(Number(proxy.port), proxy.hostname, () => socket.resetAndDestroy());
      socket.once('close', resolve); socket.once('error', reject);
    });
    const request = target => new Promise((resolve, reject) => {
      const outgoing = get({ hostname: proxy.hostname, port: proxy.port, path: target }, response => {
        let body = ''; response.setEncoding('utf8'); response.on('data', chunk => { body += chunk; });
        response.once('end', () => resolve({ status: response.statusCode, body }));
      });
      outgoing.once('error', reject);
    });
    assert.equal((await request('http://127.0.0.1:1/denied')).status, 403);
    assert.deepEqual(await request(origin + '/allowed'), { status: 200, body: 'fixture' });
  } finally {
    fake.emit('disconnected');
    await new Promise(resolve => { local.close(resolve); local.closeAllConnections(); });
  }
});
