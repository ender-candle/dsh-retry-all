import assert from 'node:assert/strict';
import test from 'node:test';

import { executeRetry } from '../src/execute.js';
import { createRetryStateMachine, foldRetryState } from '../src/state.js';

let seq = 0;
function event(type, data = {}, extra = {}) {
  seq += 1;
  return { type, seq, time: seq, data, ...extra };
}

function failedTurn(code, message = `${code} failed`, status) {
  seq = 0;
  return [
    event('turn/start', { turn: 1 }),
    event('user/message', { role: 'user', content: [{ type: 'text', text: 'hello' }], source: { kind: 'user' } }, { surfaceOp: 'append' }),
    event('step/start', { turn: 1, step: 1 }),
    event('assistant/attempt', { turn: 1, step: 1, stream: [] }),
    event('turn/end', { turn: 1, reason: { kind: 'error', error: { code, message, ...(status === undefined ? {} : { status }) } } }),
  ];
}

test('AUTH 403 failures become retryable even though native continuation excludes them', () => {
  const state = foldRetryState(failedTurn('AUTH', '403 invalid API key', 403));
  assert.equal(state.ending.code, 'AUTH');
  assert.equal(state.ending.status, 403);
  assert.equal(state.ending.seq, 5);
});

test('any error code and non-model turn errors are eligible', () => {
  for (const code of ['QUOTA', 'INVALID_REQUEST', 'CONTEXT_WINDOW_EXCEEDED', 'PLUGIN_CRASH', 'HTTP_418']) {
    const state = foldRetryState(failedTurn(code));
    assert.equal(state.ending?.code, code);
  }
});

test('repeated failed empty retry messages remain retryable', () => {
  const events = failedTurn('AUTH', '403', 403);
  events.push(event('turn/start', { turn: 2 }));
  events.push(event('user/message', { role: 'user', content: [], source: { kind: 'retry' } }, { surfaceOp: 'append' }));
  events.push(event('step/start', { turn: 2, step: 1 }));
  events.push(event('assistant/attempt', { turn: 2, step: 1, stream: [] }));
  events.push(event('turn/end', { turn: 2, reason: { kind: 'error', error: { code: 'AUTH', message: 'still 403', status: 403 } } }));
  const state = foldRetryState(events);
  assert.equal(state.ending.code, 'AUTH');
  assert.equal(state.ending.turn, 2);
  assert.equal(state.ending.seq, events.at(-1).seq);
});

test('a new turn or a completed turn clears stale failure eligibility', () => {
  const machine = createRetryStateMachine();
  let state = foldRetryState(failedTurn('AUTH'));
  state = machine.apply(state, event('turn/start', { turn: 2 }));
  assert.equal(state.ending, null);

  const completed = failedTurn('AUTH');
  completed.pop();
  completed.push(event('assistant/message', { role: 'assistant', content: [{ type: 'text', text: 'ok' }], source: { kind: 'model' } }, { surfaceOp: 'append' }));
  completed.push(event('turn/end', { turn: 1, reason: { kind: 'completed' } }));
  assert.equal(foldRetryState(completed).ending, null);
});

test('user abort, interrupted, and disposed abort defaults match conservative policy', () => {
  const base = failedTurn('AUTH');
  base.pop();
  const userStop = [...base, event('turn/end', { turn: 1, reason: { kind: 'aborted', reason: { kind: 'user' } } })];
  assert.equal(foldRetryState(userStop).ending, null);
  assert.equal(foldRetryState(userStop, { includeAborted: true }).ending.code, 'ABORTED');

  const disposedStop = [...base, event('turn/end', { turn: 1, reason: { kind: 'aborted', reason: { kind: 'disposed' } } })];
  assert.equal(foldRetryState(disposedStop).ending, null);
  assert.equal(foldRetryState(disposedStop, { includeInterrupted: true }).ending.kind, 'interrupted');

  const interrupted = [...base, event('turn/end', { turn: 1, reason: { kind: 'interrupted' } })];
  assert.equal(foldRetryState(interrupted).ending, null);
  assert.equal(foldRetryState(interrupted, { includeInterrupted: true }).ending.kind, 'interrupted');
  assert.equal(foldRetryState(interrupted, { includeInterrupted: 'false' }).ending, null);
});

function mockAgent(overrides = {}) {
  const followed = [];
  const agent = {
    status: 'idle',
    session: { header: { origin: undefined }, id: 's1' },
    inbox: { nextTurn: [], nextStep: [] },
    runMaintenance: async (task) => task(new AbortController().signal),
    followup: (message) => followed.push(message),
    ...overrides,
  };
  return { agent, followed };
}

function depsFor(agent, state, overrides = {}) {
  return {
    resolveAgent: async (sessionId) => sessionId === 's1' ? { agent } : { error: { code: 'session/not-found', message: 'missing' } },
    stateOf: () => state,
    createRpcId: () => 'rpc-1',
    createMessageId: () => 'msg-1',
    ...overrides,
  };
}

test('executeRetry follows up with an empty retry message and never inserts prompt text', async () => {
  const state = foldRetryState(failedTurn('AUTH', 'bad key', 403));
  const { agent, followed } = mockAgent();
  const result = await executeRetry({ sessionId: 's1', failureSeq: state.ending.seq }, depsFor(agent, state));
  assert.deepEqual(result, { accepted: true });
  assert.equal(followed.length, 1);
  assert.deepEqual(followed[0].content, []);
  assert.equal(followed[0].source.kind, 'retry');
  assert.equal(Object.isFrozen(followed[0]), true);
});

test('executeRetry refuses stale failures, busy agents, pending input, and subagents', async () => {
  const state = foldRetryState(failedTurn('AUTH'));

  const stale = mockAgent();
  assert.equal((await executeRetry({ sessionId: 's1', failureSeq: state.ending.seq + 1 }, depsFor(stale.agent, state))).reason, 'STALE_FAILURE');
  assert.equal(stale.followed.length, 0);

  const busy = mockAgent({ status: 'running' });
  assert.equal((await executeRetry({ sessionId: 's1', failureSeq: state.ending.seq }, depsFor(busy.agent, state))).reason, 'AGENT_BUSY');

  const queued = mockAgent({ inbox: { nextTurn: [{ id: 'q' }], nextStep: [] } });
  assert.equal((await executeRetry({ sessionId: 's1', failureSeq: state.ending.seq }, depsFor(queued.agent, state))).reason, 'PENDING_INPUT');

  const steering = mockAgent({ inbox: { nextTurn: [], nextStep: [{ source: { kind: 'user' } }] } });
  assert.equal((await executeRetry({ sessionId: 's1', failureSeq: state.ending.seq }, depsFor(steering.agent, state))).reason, 'PENDING_INPUT');

  const child = mockAgent({ session: { header: { origin: 'subagent' }, id: 's1' } });
  assert.equal((await executeRetry({ sessionId: 's1', failureSeq: state.ending.seq }, depsFor(child.agent, state))).reason, 'UNSUPPORTED_SESSION');
});

test('executeRetry refuses archived sessions and maps maintenance races to AGENT_BUSY', async () => {
  const state = foldRetryState(failedTurn('AUTH'));
  const archived = mockAgent();
  const archivedResult = await executeRetry(
    { sessionId: 's1', failureSeq: state.ending.seq },
    { ...depsFor(archived.agent, state), isArchived: () => true },
  );
  assert.equal(archivedResult.reason, 'ARCHIVED_SESSION');
  assert.equal(archived.followed.length, 0);

  const racing = mockAgent({
    runMaintenance: () => { throw new Error('agent "s1" already has active work'); },
  });
  const raceResult = await executeRetry(
    { sessionId: 's1', failureSeq: state.ending.seq },
    depsFor(racing.agent, state),
  );
  assert.equal(raceResult.reason, 'AGENT_BUSY');
  assert.equal(racing.followed.length, 0);
});

test('executeRetry serializes concurrent calls so only one continuation is admitted', async () => {
  const state = foldRetryState(failedTurn('AUTH'));
  let currentState = state;
  let maintenanceTail = Promise.resolve();
  const { agent, followed } = mockAgent({
    runMaintenance: (task) => {
      const run = maintenanceTail.then(() => {
        if (followed.length > 0) return { accepted: false, reason: 'STALE_FAILURE', message: 'already consumed' };
        return task(new AbortController().signal);
      });
      maintenanceTail = run.then(() => undefined, () => undefined);
      return run;
    },
    followup: (message) => {
      followed.push(message);
      currentState = { ...currentState, ending: null };
    },
  });
  const deps = depsFor(agent, state);
  deps.stateOf = () => currentState;
  const [first, second] = await Promise.all([
    executeRetry({ sessionId: 's1', failureSeq: state.ending.seq }, deps),
    executeRetry({ sessionId: 's1', failureSeq: state.ending.seq }, deps),
  ]);
  assert.equal(first.accepted, true);
  assert.equal(second.accepted, false);
  assert.equal(followed.length, 1);
});
