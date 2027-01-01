# dsh-retry-all

为 DeepSeek Harness（DSH）补充“所有失败都能一键手动重试”的轻量插件。

## 效果与行为

- 原生按钮只覆盖 `RATE_LIMIT`、`SERVER`、`TIMEOUT`、`TRANSPORT`、`EMPTY_RESPONSE`、`STREAM_CLOSED`、`INVALID_TOOL_ARGUMENTS`。
- 其它以 `turn/end.reason.kind === 'error'` 结束的回合（例如 `AUTH`/401/403、`QUOTA`、`INVALID_REQUEST`、`CONTEXT_WINDOW_EXCEEDED` 以及导致回合报错的插件异常）会在输入框上方显示一条紧凑的重试条。
- 原生重试按钮可见时不重复显示本插件；若原生按钮被非空草稿或附件隐藏，本插件会补位显示重试条，但点击仍不会动你的草稿。
- 点击后**只发起一次**新 Turn 续跑：调用与原生相同的 `agent.followup(空 retry 消息)`，基于已提交的会话历史继续，**不会伪造“继续”等提示文本**，也**不会清空或修改输入框草稿**。
- 不是无限自动重试：`AUTH`、配额或参数错误在未修复前点击仍会再次失败一次；新的失败会出现在会话记录里并刷新重试条，而 Host 侧的拒绝原因会以行内错误提示反馈（完整技术细节在悬停提示里）。
- 使用持久化 Session 投影，刷新页面或重开冷会话后仍能正确判断最新失败。

## 安全与边界

- 每次执行都在 `agent.runMaintenance()` 内重新校验：
  - 请求来自已认证 Connection 的 owner；
  - Agent 空闲，且目标 `failureSeq` 仍是最新一次失败；
  - 没有排队的 `nextTurn` 输入或人类 `nextStep` 插话；
  - 连续点击或并发请求只会有一次进入续跑。
- 不支持子代理/一次性子代理会话；已归档会话会被拒绝并提示先取消归档。
- 默认只处理 `error` 结束：用户停止（`aborted`）、中断恢复（`interrupted`，含 Host 关闭导致的 `disposed` 中断）和 `max-tokens` 默认都不显示，避免和自动续跑策略重叠。
- 若重试的是工具或插件异常，插件不会直接重放某个工具调用，而是开启新模型回合，让模型在已有历史（含工具结果/恢复结果）上继续。
- 每次点击都会产生一次新的模型请求（可能重复输入 token 计费）。
- Host RPC 通道为 `/dsh-retry-all`，复用 DSH 内置认证与 owner 校验。

## 配置

默认配置：

```yaml
includeAborted: false
includeInterrupted: false
includeMaxTokens: false
```

三个字段都是布尔值，可加到本插件 Loader 行的 `config` 中。省略字段使用上述默认值。配置变更后插件行重载生效。

## 安装

在本目录作为本地 bundle 安装：

- 在 DSH 的 **Plugins → Add plugin** 选择本目录；或
- 通过 `plugin_manager` 的 `install_bundle`，`target` 传本目录绝对路径。

不声明 `engines.dsh` 版本限制（开发与测试基于 DSH `0.4.0-rc.1`）。

## 开发与测试

无外部运行依赖，无构建步骤。测试覆盖纯状态折叠、错误码范围、连续空重试、并发防重、Host RPC 鉴权和客户端插槽渲染。

当前 Windows 沙箱禁止测试 runner 派生子进程，用单进程模式运行：

```sh
node --test --test-isolation=none
```
