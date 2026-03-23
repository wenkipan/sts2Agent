# STS2 自动爬塔 — 项目规格

通过 C# Mod 暴露游戏状态 HTTP API，Claude Agent SDK 驱动 ReAct 多 agent 决策。

```
┌──────────── 游戏进程 (Godot + .NET 9) ─────────────┐
│  Sts2Agent.dll                                       │
│  StateReader → JSON    HttpServer :5555              │
│  ActionRouter → 主线程  GET /phase   POST /action    │
└────────────────────┬─────────────────────────────────┘
                     │ HTTP localhost:5555
┌────────────────────▼─────────────────────────────────┐
│  Claude Agent SDK (TypeScript)                        │
│                                                       │
│  主控 Agent ──tool task──→ 战斗 SubAgent              │
│  地图/构筑/事件/商店       上下文隔离                  │
│  休息/奖励/叠加界面        出牌/药水/结束回合          │
│  复盘 → 知识库更新    ←── 结果摘要                    │
│                                                       │
│  知识库: ~/sts2/knowledge/                            │
│    xxxxx.txt  insights.md                          │
└───────────────────────────────────────────────────────┘
```

---

## 1 Mod 层概要

C# Mod 注入游戏进程，在 `localhost:5555` 暴露 HTTP API。

- 仅两个端点：`GET /phase`（返回阶段 + 完整状态）、`POST /action`（执行动作 + 返回新状态）
- 只有 4 个 phase：`combat`（turn 区分 player/enemy）、`choose`（context 区分场景）、`game_over`、`main_menu`
- 所有非战斗场景统一为 `choose` phase：返回 `options[]` + `can_skip`，agent 只需 `choose` 或 `skip`

完整 API 规范（端点、JSON schema、action 类型、线程模型、项目配置）见 **[mod-api.md](mod-api.md)**。

---

## 2 Agent 层

---

## 3 上下文工程

**压缩**：SDK 内置压缩，无额外设计。主控长期运行自动压缩早期对话，战斗 sub-agent 每场独立实例、上下文天然受限。

**日志**：游戏存档（`current_run.save`、`history/*.run`）是天然日志，agent 通过 Read/Grep 按需读取，无需自建 log。

**知识库**：所有 agent 均可读写 `./knowledge/`。主控复盘时写入，战斗 agent 战中按需查询或补充。

---

