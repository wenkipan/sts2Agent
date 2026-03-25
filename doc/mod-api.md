# Mod HTTP API 参考手册

`Sts2Agent.dll` 是运行在游戏进程内的 C# Mod，固定监听 `http://localhost:5555`。

本文档描述当前实现的真实行为，以 [mod/StateReader.cs](../mod/StateReader.cs)、[mod/ActionRouter.cs](../mod/ActionRouter.cs) 和 [mod/AgentHttpServer.cs](../mod/AgentHttpServer.cs) 为准。

## 基本约定

- 端口固定为 `5555`
- 监听地址固定为 `localhost`
- JSON 字段统一使用 `snake_case`
- 所有 `POST /action` 请求体都必须包含 `type`
- `GET /phase` 返回“完整状态”
- `POST /action` 返回“动作后的本地上下文”，并不完全等同于 `GET /phase`

## 端点总览

| 方法 | 路径 | 说明 |
|---|---|---|
| `GET` | `/` | 健康检查，返回 `{"status":"ok"}` |
| `GET` | `/phase` | 读取当前 phase 与完整上下文 |
| `POST` | `/action` | 执行动作并返回动作后的上下文 |
| `GET` | `/dump/{type}` | 导出静态数据，`type` 支持 `cards` / `relics` / `potions` / `powers` |

## `GET /phase`

唯一的状态读取入口。返回当前阶段和该阶段下的完整状态。

### `phase` 值

| phase | 含义 |
|---|---|
| `combat` | 战斗中。用 `turn` 区分 `player` / `enemy` |
| `choose` | 当前存在可选择的 UI 或房间交互 |
| `game_over` | 游戏结束 |
| `main_menu` | 主菜单 |

### `choose` 的 `context` 值

`StateReader` 当前会产出下面这些上下文。最后一列表示 `POST /action` 里的 `choose` 当前是否已实现。

| context | 来源 | `choose` 是否支持 |
|---|---|---|
| `map` | 地图选路 | 是 |
| `reward` | 战后奖励页 | 是 |
| `card_reward` | 选牌奖励页 | 是 |
| `event` | 事件房 | 是 |
| `shop` | 商店 | 是 |
| `rest_site` | 休息站 | 是 |
| `treasure` | 宝箱房 / 遗物领取 | 是 |
| `hand_select` | 战斗中手牌选择模式 | 是 |
| `deck_upgrade` | 升级选牌 overlay | 是 |
| `deck_transform` | 变形选牌 overlay | 是 |
| `deck_enchant` | 附魔选牌 overlay | 是 |
| `deck_card_select` | 牌组选择 overlay | 是 |
| `simple_card_select` | 简单选牌 overlay | 是 |
| `choose_a_card` | 选卡 overlay | 是 |
| `choose_a_relic` | 选遗物 overlay | 是 |
| `choose_a_bundle` | 选卡包 overlay | 是 |
| `crystal_sphere` | 水晶球 overlay | 否，当前会返回错误 |
| 其他 overlay 类名 | 未知 overlay 的回退类名 | 否，当前会返回错误 |

### `combat` 响应结构

`combat` 下的顶层字段如下：

| 字段 | 说明 |
|---|---|
| `phase` | 固定为 `combat` |
| `turn` | `player` 或 `enemy` |
| `detail` | 当前遭遇 ID |
| `round` | 回合数 |
| `player` | 玩家战斗摘要 |
| `hand` | 手牌列表 |
| `draw_pile_count` | 抽牌堆数量 |
| `discard_pile_count` | 弃牌堆数量 |
| `exhaust_pile_count` | 消耗堆数量 |
| `enemies` | 敌人列表 |
| `potions` | 药水槽列表，空槽位为 `null` |
| `relics` | 当前遗物列表 |

`player` 的常见字段：

- `hp`
- `energy`
- `block`
- `powers`

`hand` 中每张牌的常见字段：

- `index`
- `id`
- `cost`
- `can_play`
- `target_type`
- `type`
- `keywords`
- `upgrade_level`
- `desc`

`enemies` 中每个敌人的常见字段：

- `index`
- `id`
- `name`
- `hp`
- `block`
- `move_id`
- `intent`
- `powers`
- `is_stunned`

示例：

```json
{
  "phase": "combat",
  "turn": "player",
  "detail": "ENCOUNTER.CORPSE_SLUGS_WEAK",
  "round": 3,
  "player": {
    "hp": "54/80",
    "energy": "2/3",
    "block": 12,
    "powers": [
      {"id": "POWER.STRENGTH", "amount": 2, "desc": "力量增加 2。"}
    ]
  },
  "hand": [
    {
      "index": 0,
      "id": "CARD.STRIKE_IRONCLAD",
      "cost": 1,
      "can_play": true,
      "target_type": "AnyEnemy",
      "type": "Attack",
      "desc": "造成 6 点伤害。"
    }
  ],
  "draw_pile_count": 4,
  "discard_pile_count": 3,
  "exhaust_pile_count": 0,
  "enemies": [
    {
      "index": 0,
      "id": "MONSTER.NIBBIT",
      "name": "小啃兽",
      "hp": "22/44",
      "move_id": "BUTT_MOVE",
      "intent": [{"type": "attack", "damage": 8, "hits": 1}]
    }
  ],
  "potions": [
    {"index": 0, "id": "POTION.FIRE_POTION", "needs_target": true, "desc": "造成伤害。"},
    null
  ],
  "relics": [
    {"id": "RELIC.BURNING_BLOOD", "desc": "战斗结束时回复生命。"}
  ]
}
```

### `choose` 响应结构

所有 `choose` phase 共用这些顶层字段：

| 字段 | 说明 |
|---|---|
| `phase` | 固定为 `choose` |
| `context` | 当前选择上下文 |
| `options` | 当前可选项列表 |
| `can_skip` | 当前上下文是否允许无 index 的跳过 / 离开 / 前进 |
| `run` | 仅 `GET /phase` 的 `choose` 响应中出现 |
| `in_combat` | 当选择发生在战斗内时为 `true` |

按上下文还可能出现这些附加字段：

| 字段 | 出现场景 | 说明 |
|---|---|---|
| `event_id` | `event` | 事件 ID |
| `event_body` | `event` | 当前事件正文 |
| `is_ancient` | `event` | 是否 Ancient 事件布局 |
| `dialogue_pending` | `event` | 仍处于点击推进对白阶段 |
| `gold` | `shop` | 当前金币 |
| `select_mode` | `hand_select` | `upgrade` 或 `select` |
| `min_select` | `hand_select` | 最少选几张 |
| `max_select` | `hand_select` | 最多选几张 |
| `prompt` | `hand_select` | UI 中的选牌提示文本 |

#### `context=map`

```json
{
  "phase": "choose",
  "context": "map",
  "options": [
    {"index": 0, "col": 2, "row": 5, "type": "monster"},
    {"index": 1, "col": 4, "row": 5, "type": "elite"}
  ],
  "can_skip": false,
  "run": { "...": "..." }
}
```

#### `context=event`

```json
{
  "phase": "choose",
  "context": "event",
  "event_id": "EVENT.SUNKEN_TREASURY",
  "event_body": "你看到一个下沉的宝库。",
  "is_ancient": true,
  "dialogue_pending": true,
  "options": [
    {"index": 0, "text": "打开箱子", "enabled": true, "description": "失去生命，获得金币"},
    {"index": 1, "text": "离开", "enabled": true}
  ],
  "can_skip": false,
  "run": { "...": "..." }
}
```

#### `context=hand_select`

`hand_select` 是战斗中由卡牌或效果触发的手牌选择模式。这个上下文除了 `options` 外，还会同时附带完整的战斗信息。

```json
{
  "phase": "choose",
  "context": "hand_select",
  "in_combat": true,
  "select_mode": "upgrade",
  "min_select": 1,
  "max_select": 1,
  "prompt": "选择一张手牌升级。",
  "options": [
    {"index": 0, "id": "CARD.BASH", "type": "Attack", "cost": 2, "desc": "造成伤害并施加易伤。"}
  ],
  "player": {"hp": "48/80", "energy": "1/3"},
  "enemies": [
    {"index": 0, "id": "MONSTER.NIBBIT", "name": "小啃兽", "hp": "18/44"}
  ]
}
```

### `run` 对象

只有 `GET /phase` 的 `choose` 响应会附带 `run`。字段如下：

| 字段 | 说明 |
|---|---|
| `character` | 当前角色 ID |
| `act` | 当前章节 ID |
| `hp` | 角色 HP，格式为 `"当前/最大"` |
| `gold` | 金币 |
| `deck` | 当前牌组的卡牌 ID 列表 |
| `relics` | 当前遗物对象列表，元素含 `id`，常带 `desc` |
| `potions` | 当前药水槽对象列表，空槽位为 `null` |
| `potion_max_slots` | 药水槽上限 |
| `map` | 当前地图坐标 `{col,row}`，仅在已有坐标时出现 |
| `map_graph` | 完整地图图结构 |

注意：

- `run.relics` 和 `run.potions` 不是单纯的 ID 字符串数组，而是对象列表
- `run.map_graph` 用于路线规划，不会替代当前一步真正可点击的 `options`

`run.map_graph` 的关键字段：

| 字段 | 说明 |
|---|---|
| `width` / `height` | 地图宽高 |
| `current` | 当前坐标 |
| `start` | 起始节点 |
| `boss` | Boss 节点 |
| `second_boss` | 第二 Boss 节点，存在时出现 |
| `start_coords` | 起始可进入节点列表 |
| `nodes` | 全部节点列表，含 `visited` / `current` / `travelable` 标记 |

## `POST /action`

统一动作入口。所有动作都通过这一端点执行。

### 支持的 `type`

| `type` | 说明 |
|---|---|
| `play_card` | 打出一张牌，偏低层，适合 API 调试 |
| `play_cards` | 顺序打出多张牌，当前 Agent 主力使用的战斗动作 |
| `end_turn` | 结束回合，并等待到下一次可决策状态 |
| `use_potion` | 使用药水 |
| `discard_potion` | 丢弃药水 |
| `choose` | 处理地图、房间、奖励、overlay、战斗中选牌等选择 |

### `play_card`

低层单步接口，常用于调试单张牌：

```json
{"type":"play_card","card_index":0}
{"type":"play_card","card_index":0,"target_index":0}
```

规则：

- 只能在 `phase=combat` 且 `turn=player` 时调用
- 目标牌必须仍在当前手牌中
- `target_type=AnyEnemy` 的牌必须传 `target_index`

### `play_cards`

```json
{
  "type":"play_cards",
  "sequence":[
    {"card_index":4},
    {"card_index":3,"target_index":0},
    {"card_index":0,"target_index":0}
  ]
}
```

关键语义：

- `card_index` 基于“本次调用开始时的初始手牌快照”
- `target_index` 基于“本次调用开始时的初始敌人快照”
- 中途不会因为前一张牌离手而自动重排 index
- 某张牌打出后如果触发额外选择，后续步骤会停止

成功返回时额外包含：

- `played_steps`：本次实际完成了多少步
- `interrupted_by`：仅在成功但被打断时出现，目前常见值有 `overlay` 和 `hand_mode:<mode>`

如果前几步成功、后续某步失败，错误返回里会附带：

- `partial: true`
- `played_steps`
- `failed_step`
- 当前本地上下文

### `end_turn`

```json
{"type":"end_turn"}
```

行为：

- 只在玩家战斗回合有效
- 不会在 enemy turn 的中间快照直接返回
- 会等到下一个“可决策状态”后再返回，通常是：
- 新的 `combat/player`
- 或 `choose`
- 或 `game_over`
- 或 `main_menu`

### `use_potion`

```json
{"type":"use_potion","potion_index":0}
{"type":"use_potion","potion_index":0,"target_index":0}
```

规则：

- `potion_index` 必填
- 只有敌方目标药水才需要 `target_index`
- 自身、盟友或无目标药水不需要显式目标

### `discard_potion`

```json
{"type":"discard_potion","potion_index":0}
```

规则：

- 可在战斗中或战斗外使用
- 常用于奖励页面药水槽已满时，先腾出空位

### `choose`

单选：

```json
{"type":"choose","index":0}
```

多选：

```json
{"type":"choose","indices":[0,1]}
```

无 index：

```json
{"type":"choose"}
```

当前语义：

- `index`：选择某个单项
- `indices`：只对 `hand_select` 和 overlay confirm 类上下文有效
- 不传 `index`：表示“跳过 / 离开 / 前进 / 点 back / 推进对白”

重要限制：

- `map` 必须传 `index`
- `hand_select` 必须传 `index` 或 `indices`
- 并不是所有 `choose` 上下文都支持无 index
- `crystal_sphere` 目前虽然能在 `GET /phase` 中暴露出来，但 `POST /action` 还没有对应分发

Ancient event 的特殊情况：

- 当 `GET /phase` 返回 `context=event` 且 `dialogue_pending=true` 时
- `{"type":"choose"}` 会推进对白，而不是直接选择事件按钮

## 动作返回格式

### 成功

成功时统一返回：

```json
{"ok":true,"phase":"combat","turn":"player", ...}
{"ok":true,"phase":"choose","context":"reward","options":[...], ...}
```

说明：

- 返回值来自 `StateReader.ReadContext()`
- 会带 `phase` 和当前本地上下文
- 当前实现里不会附带 `run`
- 如果你需要最新的 `run`、`deck` 或 `map_graph`，请再调用一次 `GET /phase`

### 失败

普通失败：

```json
{"ok":false,"error":"Not in play phase"}
```

部分成功后失败：

```json
{
  "ok": false,
  "error": "Step 1: target 'MONSTER.X' no longer targetable",
  "partial": true,
  "played_steps": 1,
  "failed_step": 1,
  "phase": "choose",
  "context": "hand_select",
  "options": [ ... ]
}
```

## `GET /dump/{type}`

导出静态游戏数据。当前支持：

- `cards`
- `relics`
- `potions`
- `powers`

示例：

```bash
curl -sS localhost:5555/dump/cards > knowledge/cards.txt
curl -sS localhost:5555/dump/relics > knowledge/relics.txt
curl -sS localhost:5555/dump/potions > knowledge/potions.txt
curl -sS localhost:5555/dump/powers > knowledge/powers.txt
./scripts/dump-gamedata.sh
```

返回格式：

- `Content-Type: text/plain; charset=utf-8`
- 第一行是标题头
- 后续每行是一条 `|` 分隔记录
- 适合直接 grep

## 线程与等待模型

服务端模型如下：

```text
[后台线程] HttpListener
  -> GET /phase    -> MainThread.Read(...)
  -> POST /action  -> MainThread.Execute(...)
                      -> 等待状态稳定
                      -> 返回上下文
```

等待策略的关键点：

- 如果 phase 切回 `combat`，会继续等待到玩家再次可决策
- 非战斗切换会等待到对应界面可交互
- overlay 会等待卡片、确认按钮或返回按钮可用

这也是为什么 `POST /action` 的返回通常比简单“发完点击就回”更适合作为 Agent 的下一步输入。
