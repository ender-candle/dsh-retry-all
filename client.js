window.__ModuleLoader__.load({
  id: 'dsh-retry-all',
  factory(require) {
    const React = require('react');
    const { createElement: h, useEffect, useState } = React;
    const NS = 'retryAll';
    const RPC_CHANNEL = '/dsh-retry-all';
    const inFlight = new Set();

    const en = {
      'heading': 'Previous run did not finish',
      'action': 'Retry',
      'action.busy': 'Retrying…',
      'action.title': 'Start one continuation using the committed history; your draft stays unchanged.',
      'reason.pending': 'There is queued or steering input. Let it run or remove it before retrying.',
      'reason.stale': 'This failure is no longer the latest one. The latest state has been kept.',
      'reason.busy': 'The agent is already running.',
      'reason.noFailure': 'There is no failed turn left to retry.',
      'reason.unsupported': 'This child or one-shot agent session cannot be retried here.',
      'reason.invalid': 'The retry request is no longer valid.',
      'reason.cancelled': 'The retry request was cancelled.',
      'reason.forbidden': 'You do not have permission to retry this session.',
      'reason.archived': 'Unarchive this session before retrying.',
      'reason.failed': 'The retry could not be started. Check the session error for details.',
      'reason.unavailable': 'The session is unavailable or held by another window.',
      'reason.transport': 'The connection to the Host failed. Check the connection and try again.',
      'reason.unknown': 'Retry could not be started.',
      'ending.error': 'The model or turn request failed.',
      'ending.interrupted': 'The previous run was interrupted before completion.',
      'ending.aborted': 'The previous run was cancelled.',
      'ending.max-tokens': 'The output reached the token limit.',
    };

    const zh = {
      'heading': '上次运行未正常结束',
      'action': '重试',
      'action.busy': '重试中…',
      'action.title': '基于已提交的会话历史续跑一次；不会插入“继续”文本，也不会清空草稿。',
      'reason.pending': '当前有排队或插话消息。请先让队列执行或移除队列内容后再重试。',
      'reason.stale': '这次失败已经不是最新状态，请以当前会话状态为准。',
      'reason.busy': '智能体正在运行，请稍候。',
      'reason.noFailure': '当前已没有可重试的失败回合。',
      'reason.unsupported': '子代理或一次性代理会话不支持在这里重试。',
      'reason.invalid': '重试请求已失效。',
      'reason.cancelled': '重试请求已取消。',
      'reason.forbidden': '你没有重试此会话的权限。',
      'reason.archived': '请先取消归档此会话，再发起重试。',
      'reason.failed': '无法发起重试，请查看会话中的错误详情或稍后重试。',
      'reason.unavailable': '会话当前不可用，或正被另一个窗口占用。',
      'reason.transport': '与 Host 的连接失败，请检查连接后重试。',
      'reason.unknown': '无法发起重试。',
      'ending.error': '模型或回合请求失败。',
      'ending.interrupted': '上次运行在完成前中断。',
      'ending.aborted': '上次运行被取消。',
      'ending.max-tokens': '输出达到了长度上限。',
    };

    const CSS = `
.dsh-retry-all-dock {
  box-sizing: border-box;
  flex: none;
  width: calc(100% - 32px);
  max-width: calc(var(--dsh-composer-card-max-width, 880px) - 16px);
  margin: 0 auto;
  font-family: Inter, var(--dsw-font-family, sans-serif);
  font-size: 13px;
  line-height: 18px;
}
.dsh-retry-all-panel {
  box-sizing: border-box;
  padding: 7px 8px 7px 12px;
  border: 0.5px solid var(--dsw-alias-border-l1);
  border-radius: var(--dsw-radius-lg, 10px);
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
}
.dsh-retry-all-row {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.dsh-retry-all-icon {
  display: grid;
  flex: none;
  place-items: center;
  width: 20px;
  height: 20px;
  color: var(--dsw-alias-state-warn-primary);
}
.dsh-retry-all-summary {
  flex: 1 1 auto;
  min-width: 0;
}
.dsh-retry-all-meta {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
}
.dsh-retry-all-code {
  flex: none;
  color: var(--dsw-alias-state-error-primary);
  font-size: 12px;
  font-weight: 600;
}
.dsh-retry-all-heading {
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  white-space: nowrap;
}
.dsh-retry-all-message {
  overflow: hidden;
  margin-top: 1px;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 17px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-retry-all-button {
  box-sizing: border-box;
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-width: 76px;
  height: 30px;
  padding: 0 12px;
  border: 0.5px solid var(--dsw-alias-border-l2, var(--dsw-alias-border-l1));
  border-radius: var(--dsw-radius-md, 8px);
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-brand-primary);
  font: inherit;
  font-weight: 500;
  cursor: pointer;
}
.dsh-retry-all-button:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover, var(--dsw-alias-bg-layer-2));
}
.dsh-retry-all-button:focus-visible {
  outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary));
  outline-offset: 1px;
}
.dsh-retry-all-button:disabled {
  cursor: default;
  opacity: 0.7;
}
.dsh-retry-all-error {
  margin-top: 5px;
  color: var(--dsw-alias-state-error-primary);
  font-size: 12px;
  line-height: 17px;
  overflow-wrap: anywhere;
}
.dsh-retry-all-spinner {
  box-sizing: border-box;
  width: 13px;
  height: 13px;
  border: 1.5px solid var(--dsw-alias-border-l1);
  border-top-color: var(--dsw-alias-brand-primary);
  border-radius: 50%;
  animation: dsh-retry-all-spin 0.8s linear infinite;
}
@keyframes dsh-retry-all-spin {
  to { transform: rotate(360deg); }
}
`;

    function badgeText(failure) {
      if (failure.status !== null && failure.status !== undefined) {
        const status = String(failure.status);
        return failure.code.includes(status) ? failure.code : `${failure.code} · HTTP ${status}`;
      }
      return failure.code;
    }

    function friendlyError(error, t) {
      const keys = {
        PENDING_INPUT: 'reason.pending',
        STALE_FAILURE: 'reason.stale',
        AGENT_BUSY: 'reason.busy',
        NO_FAILED_TURN: 'reason.noFailure',
        UNSUPPORTED_SESSION: 'reason.unsupported',
        INVALID_REQUEST: 'reason.invalid',
        CANCELLED: 'reason.cancelled',
        ARCHIVED_SESSION: 'reason.archived',
        RETRY_FAILED: 'reason.failed',
        SESSION_UNAVAILABLE: 'reason.unavailable',
        'retry-all/forbidden': 'reason.forbidden',
        'retry-all/internal': 'reason.failed',
        'retry-all/not-found': 'reason.unknown',
      };
      const code = error?.code;
      const key = keys[code];
      if (key) return t(key);
      if (typeof code === 'string' && code.startsWith('session/')) return t('reason.unavailable');
      if (code === undefined || code === null || code === 'UNKNOWN') return t('reason.transport');
      return t('reason.unknown');
    }

    function WarningIcon() {
      return h('svg', { width: 18, height: 18, viewBox: '0 0 20 20', fill: 'none', 'aria-hidden': true },
        h('path', {
          d: 'M10 3.1 17.2 16H2.8L10 3.1Z',
          stroke: 'currentColor', strokeWidth: 1.5, strokeLinejoin: 'round',
        }),
        h('path', { d: 'M10 8v3.8', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' }),
        h('circle', { cx: 10, cy: 14, r: 0.9, fill: 'currentColor' }));
    }

    function RetryIcon() {
      return h('svg', { width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
        h('path', {
          d: 'M13 8a5 5 0 1 1-1.35-3.42',
          stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round',
        }),
        h('path', {
          d: 'M10.4 4.4H13V1.8',
          stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round',
        }));
    }

    function RetryAllDock(props) {
      const { useProjection, useSession, useAccess, sessionId, input, t, runRetry } = props;
      const failure = useProjection('retryAllContinuation');
      const nativeFailure = useProjection('conversationContinuation');
      const inbox = useProjection('inbox');
      const running = useSession((s) => s.running);
      const openState = useSession((s) => s.openState);
      const removed = useSession((s) => s.removed);
      const subagent = useSession((s) => s.subagent);
      const pendingSubmissions = useSession((s) => s.pendingSubmissions);
      const promptAllowed = useAccess('session/prompt');
      const [busySeq, setBusySeq] = useState(null);
      const [errorInfo, setErrorInfo] = useState(null);

      const submissionPending = (pendingSubmissions?.length ?? 0) > 0;
      const queueCount = input?.queue?.length ?? 0;
      const inputPhase = input?.phase ?? 'plain';

      useEffect(() => {
        setErrorInfo(null);
      }, [sessionId, failure?.seq, submissionPending, queueCount]);

      useEffect(() => {
        setBusySeq(null);
      }, [sessionId]);

      useEffect(() => {
        if (busySeq !== null && (failure?.seq !== busySeq || running)) setBusySeq(null);
      }, [busySeq, failure?.seq, running]);

      useEffect(() => {
        if (busySeq === null) return undefined;
        const timer = setTimeout(() => setBusySeq(null), 15000);
        return () => clearTimeout(timer);
      }, [busySeq]);

      if (!failure) return null;
      const draftEmpty = (input?.draft ?? '').trim() === '' && (input?.attachmentIds?.length ?? 0) === 0;
      const pendingHumanInput = (inbox?.['next-step'] ?? []).some((message) => message?.source?.kind === 'user');
      const nativeButtonVisible = (nativeFailure !== null && nativeFailure !== undefined)
        && draftEmpty && queueCount === 0 && !pendingHumanInput && inputPhase === 'plain';
      if (nativeButtonVisible) return null;
      if (running || removed || openState !== 'open' || subagent !== null || promptAllowed === false) return null;
      if (submissionPending || inputPhase !== 'plain' || queueCount > 0) return null;

      const busy = busySeq !== null;
      const onClick = async () => {
        if (busy) return;
        setBusySeq(failure.seq);
        setErrorInfo(null);
        try {
          await runRetry(failure.seq);
        } catch (error) {
          setErrorInfo({
            text: friendlyError(error, t),
            detail: typeof error?.message === 'string' ? error.message : '',
          });
          setBusySeq(null);
        }
      };

      const messageText = failure.message && failure.message.trim() !== ''
        ? failure.message
        : t(`ending.${failure.kind}`);
      const summary = h('div', { className: 'dsh-retry-all-summary' },
        h('div', { className: 'dsh-retry-all-meta' },
          h('span', { className: 'dsh-retry-all-code' }, badgeText(failure)),
          h('span', { className: 'dsh-retry-all-heading' }, t('heading'))),
        h('div', { className: 'dsh-retry-all-message', title: messageText }, messageText));
      const actionButton = h('button', {
        type: 'button',
        className: 'dsh-retry-all-button',
        disabled: busy,
        'aria-busy': busy,
        title: t('action.title'),
        onClick: () => { void onClick(); },
      },
        busy ? h('span', { className: 'dsh-retry-all-spinner', 'aria-hidden': true }) : h(RetryIcon),
        h('span', null, busy ? t('action.busy') : t('action')));
      const row = h('div', { className: 'dsh-retry-all-row' },
        h('span', { className: 'dsh-retry-all-icon' }, h(WarningIcon)),
        summary,
        actionButton);
      const errorLine = errorInfo === null
        ? null
        : h('div', { className: 'dsh-retry-all-error', role: 'alert', title: errorInfo.detail || undefined }, errorInfo.text);
      return h('div', { className: 'dsh-retry-all-dock', 'data-retry-all': '', 'data-failure-code': failure.code },
        h('style', null, CSS),
        h('div', { className: 'dsh-retry-all-panel' }, row, errorLine));
    }

    return {
      inject: ['slots', 'locale', 'connection'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { en, zh }), 'dsh-retry-all: dictionaries');

        async function runRetry(sessionId, failureSeq) {
          if (inFlight.has(sessionId)) throw Object.assign(new Error(), { code: 'AGENT_BUSY' });
          inFlight.add(sessionId);
          try {
            const result = await ctx.connection.rpc.call(RPC_CHANNEL, 'retry', { sessionId, failureSeq });
            if (!result || typeof result !== 'object') throw Object.assign(new Error(), { code: 'UNKNOWN' });
            if (result.ok !== true) {
              throw Object.assign(new Error(result.error?.message || ''), { code: result.error?.code || 'UNKNOWN' });
            }
            if (result.value?.accepted !== true) {
              throw Object.assign(new Error(result.value?.message || ''), { code: result.value?.reason || 'UNKNOWN' });
            }
            return true;
          } finally {
            inFlight.delete(sessionId);
          }
        }

        ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
          name: 'conversation.input.dock',
          id: 'retry-all',
          order: 40,
          locale: NS,
          inject: (sessionId) => ({ runRetry: (failureSeq) => runRetry(sessionId, failureSeq) }),
        }, RetryAllDock));
      },
    };
  },
});
