/** Pure guards and message construction for one manual continuation. */

export function refusal(reason, message) {
  return Object.freeze({ accepted: false, reason, message });
}

export function accepted() {
  return Object.freeze({ accepted: true });
}

export function buildRetryMessage(rpcId, messageId) {
  return Object.freeze({
    id: messageId,
    role: 'user',
    content: Object.freeze([]),
    source: Object.freeze({ kind: 'retry', rpcId }),
  });
}

export function validateRetryRequest(input, state, agent) {
  if (input === null || typeof input !== 'object') {
    return refusal('INVALID_REQUEST', 'Retry request must be an object.');
  }
  if (typeof input.sessionId !== 'string' || input.sessionId.length === 0) {
    return refusal('INVALID_REQUEST', 'A valid sessionId is required.');
  }
  if (!Number.isSafeInteger(input.failureSeq) || input.failureSeq < 0) {
    return refusal('INVALID_REQUEST', 'A valid failureSeq is required.');
  }
  if (agent.session?.header?.origin === 'subagent') {
    return refusal('UNSUPPORTED_SESSION', 'One-shot or child agent sessions cannot use this retry action.');
  }

  const ending = state?.ending;
  if (ending === null || ending === undefined) {
    return refusal('NO_FAILED_TURN', 'The latest turn is not a retryable failure.');
  }
  if (ending.seq !== input.failureSeq) {
    return refusal('STALE_FAILURE', 'That failure is no longer the latest one. Use the current state instead.');
  }

  const inbox = agent.inbox;
  const nextTurn = inbox?.nextTurn ?? [];
  const nextStep = inbox?.nextStep ?? [];
  if (nextTurn.length > 0 || nextStep.some((message) => message?.source?.kind === 'user')) {
    return refusal('PENDING_INPUT', 'Pending queued or steering input takes priority. Let it run or remove it first.');
  }
  return null;
}

export async function executeRetry(input, deps) {
  const { resolveAgent, stateOf, createRpcId, createMessageId } = deps;
  if (typeof input?.sessionId !== 'string' || input.sessionId.length === 0) {
    return refusal('INVALID_REQUEST', 'A valid sessionId is required.');
  }
  if (!Number.isSafeInteger(input.failureSeq) || input.failureSeq < 0) {
    return refusal('INVALID_REQUEST', 'A valid failureSeq is required.');
  }
  if (deps.signal?.aborted) {
    return refusal('CANCELLED', 'The retry request was cancelled.');
  }
  if (deps.isArchived?.(input.sessionId) === true) {
    return refusal('ARCHIVED_SESSION', 'Unarchive this session before retrying.');
  }

  try {
    const resolved = await resolveAgent(input.sessionId);
    if (!resolved || !resolved.agent) {
      const reason = typeof resolved?.error?.code === 'string' ? resolved.error.code : 'SESSION_UNAVAILABLE';
      const message = typeof resolved?.error?.message === 'string'
        ? resolved.error.message
        : 'Session could not be resolved.';
      return refusal(reason, message);
    }
    const agent = resolved.agent;
    if (agent.status !== 'idle') {
      return refusal('AGENT_BUSY', 'The agent is already running. Wait for it to finish or stop it first.');
    }

    return await agent.runMaintenance(async () => {
      if (deps.signal?.aborted) return refusal('CANCELLED', 'The retry request was cancelled.');
      if (deps.isArchived?.(input.sessionId) === true) {
        return refusal('ARCHIVED_SESSION', 'Unarchive this session before retrying.');
      }
      const state = stateOf(agent.session);
      const denied = validateRetryRequest(input, state, agent);
      if (denied !== null) return denied;
      agent.followup(buildRetryMessage(createRpcId(), createMessageId()));
      return accepted();
    });
  } catch (error) {
    const message = typeof error?.message === 'string' && error.message.trim() !== ''
      ? error.message
      : String(error);
    if (/already has active work|maintenance task|already running/i.test(message)) {
      return refusal('AGENT_BUSY', message);
    }
    return refusal('RETRY_FAILED', message || 'Retry was rejected.');
  }
}

export function defaultMessageId() {
  return globalThis.crypto.randomUUID();
}

export function defaultRpcId() {
  return globalThis.crypto.randomUUID();
}
