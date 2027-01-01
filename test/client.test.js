import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = fs.readFileSync(path.join(root, 'client.js'), 'utf8');

function createHooks(React) {
  const slots = [];
  let cursor = 0;
  let pending = [];
  const api = {
    ...React,
    useState(initial) {
      const index = cursor++;
      if (!slots[index]) slots[index] = { value: typeof initial === 'function' ? initial() : initial };
      const setValue = (next) => {
        const slot = slots[index];
        slot.value = typeof next === 'function' ? next(slot.value) : next;
      };
      return [slots[index].value, setValue];
    },
    useEffect(effect, deps) {
      const index = cursor++;
      const previous = slots[index];
      const changed = !previous || deps.length !== previous.deps.length || deps.some((value, i) => !Object.is(value, previous.deps[i]));
      if (changed) {
        pending.push(() => {
          previous?.cleanup?.();
          const cleanup = effect();
          slots[index] = { deps, cleanup };
        });
      }
    },
  };
  return {
    React: api,
    render(Component, props) {
      cursor = 0;
      pending = [];
      const tree = Component(props);
      const work = pending;
      pending = [];
      for (const run of work) run();
      return tree;
    },
  };
}

function nodesOf(node) {
  if (node === null || node === undefined || typeof node !== 'object') return [];
  return [node, ...(node.children ?? []).flatMap(nodesOf)];
}

function textOf(node) {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node !== 'object') return String(node);
  return (node.children ?? []).map(textOf).join('');
}

function dictionaryText(dict, key, values = {}) {
  let value = dict[key] ?? key;
  for (const [name, replacement] of Object.entries(values)) value = value.replaceAll(`{${name}}`, String(replacement));
  return value;
}

// Hook-aware harness retaining the slot registration spec directly.
function mountClient(options) {
  const ReactBase = { createElement: (type, props, ...children) => ({ type, props: props ?? {}, children: children.flat(Infinity) }) };
  const hooks = createHooks(ReactBase);
  const capturedReact = hooks.React;
  let loaded;
  vm.runInNewContext(source, {
    window: { __ModuleLoader__: { load(value) { loaded = value; } } },
    setTimeout: () => 1,
    clearTimeout: () => {},
  });
  const plugin = loaded.factory((name) => name === 'react' ? capturedReact : (() => { throw new Error(name); })());

  let spec;
  let Component;
  const calls = [];
  const ctx = {
    effect: (fn) => fn(),
    locale: { register: () => () => {} },
    connection: { rpc: { call: async (channel, endpoint, payload) => { calls.push({ channel, endpoint, payload }); return options.rpc(payload); } } },
    slots: {
      inject: (_key, cb) => cb(),
      register(value, comp) { spec = value; Component = comp; return () => {}; },
    },
  };
  assert.deepEqual(Array.from(plugin.inject), ['slots', 'locale', 'connection']);
  plugin.apply(ctx);
  assert.equal(loaded.id, 'dsh-retry-all');
  assert.equal(spec.id, 'retry-all');
  assert.equal(spec.locale, 'retryAll');
  const runRetry = spec.inject('s1').runRetry;
  const session = { running: false, openState: 'open', removed: false, subagent: null, pendingSubmissions: [], ...(options.sessionPatch ?? {}) };
  const t = (key, values) => dictionaryText(options.locale === 'en'
    ? {
      'action': 'Retry', 'heading': 'Previous run did not finish',
      'reason.pending': 'There is queued or steering input. Let it run or remove it before retrying.',
    }
    : {
      'action': '重试', 'action.busy': '重试中…', 'heading': '上次运行未正常结束',
      'reason.pending': '当前有排队或插话消息。请先让队列执行或移除队列内容后再重试。',
    }, key, values);

  const props = (extra = {}) => ({
    sessionId: 's1',
    useProjection: (key) => {
      if (key === 'retryAllContinuation') return options.failure;
      if (key === 'conversationContinuation') return options.nativeFailure ?? null;
      if (key === 'inbox') return { 'next-turn': [], 'next-step': [] };
      return undefined;
    },
    useSession: (selector) => selector(session),
    useAccess: () => options.promptAllowed ?? true,
    runRetry,
    t,
    ...extra,
  });
  return {
    render: (extra) => hooks.render(Component, props(extra)),
    calls,
  };
}

const authFailure = { seq: 42, turn: 1, kind: 'error', code: 'AUTH', status: 403, message: '403 invalid API key' };
const tick = () => new Promise((resolve) => setImmediate(resolve));

test('client shows AUTH failure with badge, calls RPC, and shows busy state', async () => {
  let release;
  const pendingRpc = new Promise((resolve) => { release = resolve; });
  const ui = mountClient({ failure: authFailure, rpc: () => pendingRpc });
  const tree = ui.render({ input: { draft: 'my unsent draft' } });
  assert.equal(tree.props['data-failure-code'], 'AUTH');
  const nodes = nodesOf(tree);
  const button = nodes.find((node) => node.type === 'button');
  assert.equal(textOf(button), '重试');
  assert.ok(nodes.some((node) => typeof node.props.className === 'string' && node.props.className.includes('code') && textOf(node) === 'AUTH · HTTP 403'));

  button.props.onClick();
  const busyTree = ui.render();
  assert.equal(nodesOf(busyTree).find((node) => node.type === 'button').props.disabled, true);
  release({ ok: true, value: { accepted: true } });
  await tick();
  assert.equal(ui.calls.length, 1);
  assert.equal(ui.calls[0].channel, '/dsh-retry-all');
  assert.equal(ui.calls[0].endpoint, 'retry');
  assert.equal(ui.calls[0].payload.sessionId, 's1');
  assert.equal(ui.calls[0].payload.failureSeq, 42);
});

test('client hides native-retryable, running, subagent, or denied sessions', () => {
  assert.equal(mountClient({ failure: { ...authFailure, code: 'RATE_LIMIT' }, nativeFailure: 42, rpc: () => ({}) }).render(), null);
  assert.equal(mountClient({ failure: authFailure, sessionPatch: { running: true }, rpc: () => ({}) }).render(), null);
  assert.equal(mountClient({ failure: authFailure, sessionPatch: { subagent: { address: {} } }, rpc: () => ({}) }).render(), null);
  assert.equal(mountClient({ failure: authFailure, promptAllowed: false, rpc: () => ({}) }).render(), null);
});

test('client supplements native retry when draft hides it and yields during submission or queue', () => {
  assert.ok(mountClient({
    failure: { ...authFailure, code: 'RATE_LIMIT' },
    nativeFailure: 42,
    rpc: () => ({}),
  }).render({ input: { draft: 'unsent draft', attachmentIds: [], queue: [], phase: 'plain' } }) !== null);

  assert.equal(mountClient({
    failure: authFailure,
    rpc: () => ({}),
  }).render({ input: { draft: '', attachmentIds: [], queue: [], phase: 'submitting' } }), null);

  assert.equal(mountClient({
    failure: authFailure,
    sessionPatch: { pendingSubmissions: [{ id: 'p1' }] },
    rpc: () => ({}),
  }).render(), null);
});

test('client renders localized inline error and restores button on refusal', async () => {
  const ui = mountClient({
    failure: authFailure,
    rpc: () => ({ ok: true, value: { accepted: false, reason: 'PENDING_INPUT', message: 'busy' } }),
  });
  const button = nodesOf(ui.render()).find((node) => node.type === 'button');
  button.props.onClick();
  await tick();
  const tree = ui.render();
  const alert = nodesOf(tree).find((node) => node.props.role === 'alert');
  assert.ok(alert);
  assert.equal(textOf(alert), '当前有排队或插话消息。请先让队列执行或移除队列内容后再重试。');
  assert.equal(nodesOf(tree).find((node) => node.type === 'button').props.disabled, false);
});
