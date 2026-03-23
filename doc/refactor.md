问题 1: Bash + curl 是根本性的架构错误
改用自定义toolcall

当前可以分为 phase choose  playcard use_potion endturn

或者能否进一步，将 playcard use_potion endturn放到choose中


问题 2: 每次出牌返回完整状态 — 巨大的 token 浪费


在同一轮中：endturn之前
考虑能否采用`<system-render>` 之类的标签（不一定，寻找最佳实践），记录当前回合（endturn之前）敌人的意图，只需一个即可

对其他不会随着卡牌打出而变化的元素同理

在跨轮间：限定这场战斗

对deck等不会随着本场战斗而变化的元素，考虑采用采用`<system-render>` 之类的标签（不一定，寻找最佳实践），只注入一次prompt



问题 3: 卡牌 description 无限重复

如果可以将description移到deck里，agent自己就可以通过上下文知道手里这张牌是干什么的了

问题 4: 敌人意图是裸 ID，缺少关键决策信息

只给意图是无用的，必须要暴露意图类型和伤害值

问题 5: 每次 tool call 都是一次 LLM 推理

与其包装toocall,不如让play card支持传入数组，表示使用abc卡

问题 6: 非战斗流程也有冗余 round-trip 
暂时不处理


更加致命的问题是：description这个东西，agent能通过名字去查询吗？如果可以查询，做的这些prompt设计没有从第一性原理出发