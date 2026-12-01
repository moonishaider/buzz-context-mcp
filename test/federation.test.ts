import test from 'node:test';
import assert from 'node:assert/strict';
import { BuzzClient } from '../src/client.js';
import { BuzzReader } from '../src/reader.js';
import { createServer } from '../src/server.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { fixture } from './fixture.js';

test('relay federation policy gates protected MCP reads before signed requests', async t => {
  const advertised = {federated_identity: {core: 'client-attached'}, limitation: {federated_identity: true}};
  const cases: {name: string; capabilities: Record<string, unknown>; allowed: boolean}[] = [
    {name: 'legacy relay', capabilities: {}, allowed: true},
    {name: 'explicitly optional', capabilities: {...advertised, requires_nip_fi: false}, allowed: true},
    {name: 'explicitly required', capabilities: {...advertised, requires_nip_fi: true}, allowed: false},
    {name: 'required without capability fields', capabilities: {requires_nip_fi: true}, allowed: false},
    {name: 'advertised without policy', capabilities: advertised, allowed: false},
    {name: 'advertised in limitations only', capabilities: {limitation: advertised.limitation}, allowed: false},
    {name: 'malformed policy', capabilities: {...advertised, requires_nip_fi: 'false'}, allowed: false},
  ];
  for (const {name, capabilities, allowed} of cases) {
    await t.test(name, async t => {
      const relay = await fixture(capabilities);
      const buzz = new BuzzClient(relay.origin, relay.alice, {testLoopback: true});
      const server = createServer(new BuzzReader(buzz));
      const client = new Client({name: 'federation-test', version: '1.0.0'});
      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      t.after(async () => {
        await client.close();
        await server.close();
        buzz.dispose();
        await relay.close();
      });
      await server.connect(serverTransport);
      await client.connect(clientTransport);
      const read = () => client.callTool({name: 'list_channels', arguments: {limit: 1}});
      const result = await read();
      assert.equal(result.isError === true, !allowed);
      assert.equal(relay.requests.length > 0, allowed);
      if (!allowed) assert.match(JSON.stringify(result), /UNSUPPORTED_AUTH/);
      if (name === 'explicitly optional') {
        const requests = relay.requests.length;
        capabilities.requires_nip_fi = true;
        const changed = await read();
        assert.equal(changed.isError, true);
        assert.match(JSON.stringify(changed), /UNSUPPORTED_AUTH/);
        assert.equal(relay.requests.length, requests);
      }
    });
  }
});
