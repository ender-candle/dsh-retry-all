import assert from 'node:assert/strict';
import test from 'node:test';

import { apply, PROJECTION_KEY, RPC_CHANNEL } from '../index.js';
import { foldRetryState } from '../src/state.js';
import { failureViewSchema, retryStateSchema } from '../src/schema.js';

function failureEvents(code = 'AUTH', status = 403) {
  return [
    { type: 'turn/start', seq: 1, time: 1, data: { turn: 1 } },
    { type: 'user/message', seq: 2, time: 2, surfaceOp: 'append', data: { role: 'user', content: [{ type: 'text', text: 'hi' }], source: { kind: 'user' } } },
    { type: 'step/start', seq: 3, time: 3, data: { turn: 1, step: 1 } },
    { type: 'assistant/attempt', seq: 4, time: 4, data: { turn: 1, step: 1, stream: [] } },
    { type: 'turn/end', seq: 5, time: 5, data: { turn: 1, reason: { kind: 'error', error: { code, message: 'bad credentials', status } } } },
  ];
}

function createHostFixture() {
  const session = { id: 's1', header: {}, events: failureEvents() };
  const followed = [];
  const agent = {
    status: 'idle',
    session,
    inbox: { nextTurn: [], nextStep: [] },
    runMaintenance: async (task) => task(new AbortController().signal),
    followup(message) {
      followed.push(message);
      agent.inbox.nextTurn.push(message);
    },
  };
  let projectionDef;
  let rpcHandler;
  let rpcDisposed = false;
  let projectionDisposed = false;
  const effects = [];
  const ctx = {
    logger: { error() {} },
    get: () => undefined,
    sessionProjections: {
      register: async (definition) => {
        projectionDef = definition;
        return {
          stateOf: (subject) => foldRetryState(subject.events),
          dispose: async () => { projectionDisposed = true; },
        };
      },
    },
    sessionController: {
      resolveAgent: async (id) => id === 's1' ? { agent } : { error: { code: 'session/not-found', message: 'missing' } },
    },
    connection: {
      rpc: {
        handle: (channel, handler) => {
          assert.equal(channel, RPC_CHANNEL);
          rpcHandler = handler;
          return async () => { rpcDisposed = true; };
        },
      },
    },
    effect(fn) {
      const dispose = fn();
      effects.push(dispose);
      return dispose;
    },
  };
  return {
    ctx, agent, followed, effects,
    get projectionDef() { return projectionDef; },
    callRpc: (...args) => rpcHandler(...args),
    wasRpcDisposed: () => rpcDisposed,
    wasProjectionDisposed: () => projectionDisposed,
  };
}

test('Host registers projection, enforces owner and RPC endpoint, and disposes RPC channel', async () => {
  const fixture = createHostFixture();
  await apply(fixture.ctx, {});
  assert.equal(fixture.projectionDef.key, PROJECTION_KEY);
  assert.equal(fixture.projectionDef.stateVersion, 1);

  const unknown = await fixture.callRpc('other', {}, new AbortController().signal, { principal: { kind: 'owner' } });
  assert.equal(unknown.ok, false);
  assert.equal(unknown.error.code, 'retry-all/not-found');

  const forbidden = await fixture.callRpc('retry', { sessionId: 's1', failureSeq: 5 }, new AbortController().signal, { principal: { kind: 'guest' } });
  assert.equal(forbidden.ok, false);
  assert.equal(forbidden.error.code, 'retry-all/forbidden');
  assert.equal(fixture.followed.length, 0);

  const ok = await fixture.callRpc('retry', { sessionId: 's1', failureSeq: 5 }, new AbortController().signal, { principal: { kind: 'owner' } });
  assert.deepEqual(ok, { ok: true, value: { accepted: true } });
  assert.equal(fixture.followed.length, 1);
  assert.deepEqual(fixture.followed[0].content, []);
  assert.equal(fixture.followed[0].source.kind, 'retry');

  for (const dispose of fixture.effects) await dispose();
  assert.equal(fixture.wasRpcDisposed(), true);
  assert.equal(fixture.wasProjectionDisposed(), true);
});

test('custom projection schemas validate and preserve object identity', () => {
  const state = foldRetryState(failureEvents());
  assert.equal(retryStateSchema.parse(state), state);
  assert.equal(failureViewSchema.parse(state.ending), state.ending);
  assert.equal(failureViewSchema.parse(null), null);
  assert.throws(() => failureViewSchema.parse({ ...state.ending, code: '' }), /ending.code/);
  assert.throws(() => retryStateSchema.parse({ ...state, admitted: 'yes' }), /state flags/);
});
