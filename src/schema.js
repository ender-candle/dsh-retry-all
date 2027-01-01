/** Minimal Typert-compatible Zod-like validators (only .parse is used by SessionData/Projections). */

const KINDS = new Set(['error', 'aborted', 'interrupted', 'max-tokens']);

function invalid(message) {
  throw new TypeError(`dsh-retry-all: ${message}`);
}

function parseEnding(value) {
  if (value === null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) invalid('ending must be an object or null');
  if (!Number.isSafeInteger(value.seq) || value.seq < 0) invalid('ending.seq must be a non-negative integer');
  if (!Number.isSafeInteger(value.turn) || value.turn < 0) invalid('ending.turn must be a non-negative integer');
  if (!KINDS.has(value.kind)) invalid('ending.kind is invalid');
  if (typeof value.code !== 'string' || value.code.length === 0) invalid('ending.code must be non-empty');
  if (value.status !== null && (typeof value.status !== 'number' || !Number.isFinite(value.status))) {
    invalid('ending.status must be a finite number or null');
  }
  if (typeof value.message !== 'string') invalid('ending.message must be a string');
  return value;
}

export const retryStateSchema = {
  parse(value) {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) invalid('state must be an object');
    if (typeof value.admitted !== 'boolean' || typeof value.failedAttempt !== 'boolean') invalid('state flags must be booleans');
    parseEnding(value.ending);
    return value;
  },
};

export const failureViewSchema = {
  parse(value) {
    return parseEnding(value);
  },
};
