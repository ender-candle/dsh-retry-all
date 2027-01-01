/** Host half: durable retry eligibility projection + one-shot continuation RPC. */

import { defaultMessageId, defaultRpcId, executeRetry } from './src/execute.js';
import { createRetryStateMachine, resolveRetryOptions } from './src/state.js';
import { failureViewSchema, retryStateSchema } from './src/schema.js';

export const inject = ['connection', 'sessionProjections', 'sessionController'];

export const PROJECTION_KEY = 'retryAllContinuation';
export const RPC_CHANNEL = '/dsh-retry-all';

function rpcFailure(code, message) {
  return { ok: false, error: { code, message, details: {} } };
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

export async function apply(ctx, config = {}) {
  const machine = createRetryStateMachine(resolveRetryOptions(config));
  const handle = await ctx.sessionProjections.register({
    key: PROJECTION_KEY,
    stateVersion: 1,
    stateSchema: retryStateSchema,
    init: machine.init,
    apply: machine.apply,
    wire: {
      viewSchema: failureViewSchema,
      view: (state) => state.ending,
    },
  });

  ctx.effect(() => async () => { await handle.dispose(); }, 'dsh-retry-all: projection');

  const isArchived = (sessionId) => {
    const ids = ctx.get('workspaceRegistry')?.archivedSessionIds;
    if (Array.isArray(ids)) return ids.includes(sessionId);
    return ids?.has?.(sessionId) === true;
  };

  const handler = async (endpoint, payload, signal, peer) => {
    if (endpoint !== 'retry') return rpcFailure('retry-all/not-found', `Unknown endpoint "${endpoint}".`);
    if (peer?.principal?.kind !== 'owner') {
      return rpcFailure('retry-all/forbidden', 'Only the local session owner can trigger a retry.');
    }
    try {
      const value = await executeRetry(payload, {
        resolveAgent: (sessionId) => ctx.sessionController.resolveAgent(sessionId),
        stateOf: (session) => handle.stateOf(session),
        createRpcId: defaultRpcId,
        createMessageId: defaultMessageId,
        isArchived,
        signal,
      });
      return { ok: true, value };
    } catch (error) {
      ctx.logger?.error?.('dsh-retry-all: retry RPC failed', error);
      return rpcFailure('retry-all/internal', errorMessage(error));
    }
  };

  ctx.effect(() => ctx.connection.rpc.handle(RPC_CHANNEL, handler), 'dsh-retry-all: RPC channel');
}
