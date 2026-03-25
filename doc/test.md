# STS2 Agent API 测试手册

## GET /phase — 读取状态

```bash
# 健康检查
curl localhost:5555/

# 当前阶段 + 完整状态（唯一的 GET 端点）
# 战斗：phase=combat, turn=player/enemy + hand/enemies/player/potions/relics
# 非战斗：phase=choose, context=xxx + options + can_skip + run
curl localhost:5555/phase

# 格式化查看
curl -s localhost:5555/phase | python3 -m json.tool
```

## POST /action — 执行动作

### 战斗

```bash
# 出牌（无目标）
curl -X POST localhost:5555/action -d '{"type":"play_card","card_index":0}'

# 出牌（指定目标）
curl -X POST localhost:5555/action -d '{"type":"play_card","card_index":0,"target_index":0}'

# 结束回合
curl -X POST localhost:5555/action -d '{"type":"end_turn"}'
# end_turn 会等待到下一次可决策状态再返回，而不是先返回 enemy-turn 快照。
# 预期结果：
# - phase=combat, turn=player
# - 或 phase=choose
# - 或 phase=game_over
# - 或 phase=main_menu

# 使用药水
curl -X POST localhost:5555/action -d '{"type":"use_potion","potion_index":0}'

# 使用药水（指定目标）
curl -X POST localhost:5555/action -d '{"type":"use_potion","potion_index":0,"target_index":0}'
```

### choose — 统一选择（适用于所有非战斗选择）

根据当前 context 自动分发，agent 只需传 index：

```bash
# 通用格式
curl -X POST localhost:5555/action -d '{"type":"choose","index":0}'

# 多选（仅 overlay confirm 类型需要，如升级多张卡）
curl -X POST localhost:5555/action -d '{"type":"choose","indices":[0,1]}'
```

适用的 context 及对应操作：

| context | choose 做了什么 |
|---|---|
| map | 选路（index 对应 options 中的节点） |
| treasure (open_chest) | 开宝箱 |
| treasure (relic) | 选遗物 |
| event | 选事件选项 |
| rest_site | 选休息站选项（heal/smith/lift 等） |
| shop | 购买商品 |
| reward | 领取奖励 |
| card_reward | 选卡 |
| choose_a_card | 选卡（overlay） |
| choose_a_relic | 选遗物（overlay） |
| choose_a_bundle | 选卡牌包（overlay） |
| deck_upgrade / deck_transform / deck_enchant | 选卡+自动确认 |
| deck_card_select / simple_card_select | 选卡+自动确认 |

### choose（不带 index）— 跳过/前进/离开

```bash
# 跳过/关闭/前进（选牌跳过、奖励关闭、商店/休息站/宝箱房离开 等）
curl -X POST localhost:5555/action -d '{"type":"choose"}'
```

## 典型流程

### 战斗结束 → 地图
1. `GET /phase` → phase=choose, context=reward，含 options（奖励列表）
2. `POST choose {index:0}` × N → 逐个领取
3. 如果有选牌：响应的 context=card_reward，含卡牌 options
4. `POST choose {index:1}` 或 `POST choose`（不带 index） → 选牌或跳过
5. `POST choose`（不带 index） → 关闭奖励界面
6. `GET /phase` → phase=choose, context=map，options 显示可选路径
7. `POST choose {index:0}` → 选路

### 宝箱房
1. `GET /phase` → phase=choose, context=treasure, options=[{type:"open_chest"}]
2. `POST choose {index:0}` → 开箱，返回遗物 options
3. `POST choose {index:0}` → 选遗物
4. `POST choose`（不带 index） → 离开

### 休息站 → Smith
1. `GET /phase` → phase=choose, context=rest_site，含 options 列表
2. `POST choose {index:N}` → 选择铁匠
3. `GET /phase` → phase=choose, context=deck_upgrade，含卡牌 options
4. `POST choose {index:N}` → 选卡升级（自动确认）
5. `POST choose`（不带 index） → 离开休息站

### 商店
1. `GET /phase` → phase=choose, context=shop，含 options 列表
2. `POST choose {index:N}` → 购买（删卡会打开 deck_card_select overlay）
3. 若进入 deck_card_select：`POST choose {index:N}` → 选择要删的卡
4. `POST choose`（不带 index） → 离开商店
