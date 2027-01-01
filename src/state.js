/** Pure, durable-log state for retry-all eligibility. No runtime dependencies. */

export const EMPTY_RETRY_STATE = Object.freeze({
  admitted: false,
  failedAttempt: false,
  ending: null,
});

export function resolveRetryOptions(options = {}) {
  return {
    includeAborted: options.includeAborted === true,
    includeInterrupted: options.includeInterrupted === true,
    includeMaxTokens: options.includeMaxTokens === true,
  };
}

function textOf(value, fallback = '') {
  const text = typeof value === 'string' ? value.trim() : '';
  return (text || fallback).slice(0, 1000);
}

function statusOf(reason) {
  const status = reason?.error?.status;
  return typeof status === 'number' && Number.isFinite(status) ? status : null;
}

function endingFor(state, event, options) {
  if (!state.admitted) return null;
  const reason = event.data?.reason;
  if (reason === null || typeof reason !== 'object') return null;

  switch (reason.kind) {
    case 'error':
      return {
        seq: event.seq,
        turn: typeof event.data.turn === 'number' ? event.data.turn : 0,
        kind: 'error',
        code: textOf(reason.error?.code, 'UNKNOWN'),
        status: statusOf(reason),
        message: textOf(reason.error?.message),
      };
    case 'aborted': {
      // Host shutdown/disposal is an interruption, not a user stop.
      if (reason.reason?.kind === 'disposed') {
        return options.includeInterrupted
          ? {
              seq: event.seq,
              turn: typeof event.data.turn === 'number' ? event.data.turn : 0,
              kind: 'interrupted',
              code: 'INTERRUPTED',
              status: null,
              message: '',
            }
          : null;
      }
      return options.includeAborted
        ? {
            seq: event.seq,
            turn: typeof event.data.turn === 'number' ? event.data.turn : 0,
            kind: 'aborted',
            code: 'ABORTED',
            status: null,
            message: '',
          }
        : null;
    }
    case 'interrupted':
      return options.includeInterrupted
        ? {
            seq: event.seq,
            turn: typeof event.data.turn === 'number' ? event.data.turn : 0,
            kind: 'interrupted',
            code: 'INTERRUPTED',
            status: null,
            message: '',
          }
        : null;
    case 'max-tokens':
      return options.includeMaxTokens
        ? {
            seq: event.seq,
            turn: typeof event.data.turn === 'number' ? event.data.turn : 0,
            kind: 'max-tokens',
            code: 'MAX_TOKENS',
            status: null,
            message: '',
          }
        : null;
    default:
      return null;
  }
}

export function createRetryStateMachine(options = {}) {
  const resolved = resolveRetryOptions(options);
  return {
    init() {
      return EMPTY_RETRY_STATE;
    },
    apply(state, event) {
      switch (event.type) {
        case 'turn/start':
          return EMPTY_RETRY_STATE;
        case 'step/start':
          return state.failedAttempt ? { ...state, failedAttempt: false } : state;
        case 'assistant/message':
          return state.failedAttempt ? { ...state, failedAttempt: false } : state;
        case 'user/message': {
          if (state.admitted || event.surfaceOp !== 'append') return state;
          const sourceKind = event.data?.source?.kind;
          const content = event.data?.content;
          const length = Array.isArray(content) ? content.length : 0;
          const admitted = (sourceKind === 'user' && length > 0)
            || (sourceKind === 'retry' && length === 0);
          return admitted ? { ...state, admitted: true } : state;
        }
        case 'assistant/attempt':
          return state.failedAttempt ? state : { ...state, failedAttempt: true };
        case 'turn/end': {
          const ending = endingFor(state, event, resolved);
          return ending === null
            ? EMPTY_RETRY_STATE
            : { admitted: state.admitted, failedAttempt: state.failedAttempt, ending };
        }
        default:
          return state;
      }
    },
  };
}

export function foldRetryState(events, options = {}) {
  const machine = createRetryStateMachine(options);
  let state = machine.init();
  for (const event of events) state = machine.apply(state, event);
  return state;
}
