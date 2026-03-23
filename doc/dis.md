发现了一个异步引起的bug,引出了一个重构想法

先看日志
[06:50:09.273] [INFO ] [result] ← [{"type":"text","text":"OK\n=== CHOOSE: map ===\nCan skip: false\n\nOPTIONS:\n  [0] (4,11) restsite"}]
[06:50:11.771] [INFO ] [think] 好，事件结束了。进入地图选择。休息站。
[06:50:12.226] [INFO ] [text] 选休息站。
[06:50:12.477] [INFO ] [tool] mcp__sts2__choose({"index":0})
[06:50:13.106] [INFO ] [result] ← [{"type":"text","text":"OK\n=== CHOOSE: rest_site ===\nCan skip: false"}]
[06:50:15.527] [INFO ] [think] 休息站。让我尝试选择smith升级。
[06:50:15.805] [INFO ] [tool] mcp__sts2__choose({"index":0})
[06:50:16.306] [INFO ] [result] ← [{"type":"text","text":"OK\n=== CHOOSE: rest_site ===\nCan skip: false\n\nOPTIONS:\n  [0] HEAL\n  [1] SMITH"}]
[06:50:18.456] [INFO ] [think] 好！选SMITH升级卡牌。
[06:50:18.916] [INFO ] [text] 选 **SMITH** 升级。
[06:50:19.128] [INFO ] [tool] mcp__sts2__choose({"index":1})
[06:50:19.138] [INFO ] [result] ← [{"type":"text","text":"ERROR: Index 1 out of range (options: 0)"}]
[06:50:21.915] [INFO ] [think] 只有0选项？可能是显示问题。让我试试不传index或者传0。
[06:50:22.182] [INFO ] [tool] mcp__sts2__choose({"index":0})
[06:50:22.205] [INFO ] [result] ← [{"type":"text","text":"ERROR: Index 0 out of range (options: 0)"}]
[06:50:24.669] [INFO ] [think] 出错了。让我获取状态。

看这一块：

[06:50:12.477] [INFO ] [tool] mcp__sts2__choose({"index":0})
[06:50:13.106] [INFO ] [result] ← [{"type":"text","text":"OK\n=== CHOOSE: rest_site ===\nCan skip: false"}]
[06:50:15.527] [INFO ] [think] 休息站。让我尝试选择smith升级。
[06:50:15.805] [INFO ] [tool] mcp__sts2__choose({"index":0})
[06:50:16.306] [INFO ] [result] ← [{"type":"text","text":"OK\n=== CHOOSE: rest_site ===\nCan skip: false\n\nOPTIONS:\n  [0] HEAL\n  [1] SMITH"}]

选择来到休息站后，agent直接choose 0（也就是休息了），因为来到休息站的时候没有立刻给出选项，后续给出的反馈[0] HEAL\n  [1] SMITH"是选择后的！

curl http://localhost:5555/action -d '{"type":"choose","index":0}' （此处选择choose 0 也就是休息）
{"ok":true,"phase":"choose","context":"rest_site","options":[{"index":0,"type":"HEAL","enabled":true},{"index":1,"type":"SMITH","enabled":true}],"can_skip":false}


现象上的逻辑是：agent想要升级卡牌，但是他在进入休息站后，没有立即获得反馈：[06:50:12.477] [INFO ] [tool] mcp__sts2__choose({"index":0})
[06:50:13.106] [INFO ] [result] ← [{"type":"text","text":"OK\n=== CHOOSE: rest_site ===\nCan skip: false"}]，他尝试了choose 0,直接完成了休息，choose 0 返回了错误的结果0] HEAL\n  [1] SMITH"}]让agent误以为他还在选择休息还是锻造，从而选择了锻造，造成了最后的错误，

需要确认两处

1.为什么进入休息站后没有立刻给出可选项 
map -> rest_site
ChooseMap 在 phase/context 一变就返回
phase 仅按房间类型判定为 rest_site：StateReader.cs 
但选项读取依赖 NRun.Instance.RestSiteRoom 上的按钮：StateReader.cs
地图选择后只等 phase/context 变化就返回

2.为什么choose 0 后错误地给出了选项
真实休息站处理是异步：先隐藏按钮 0.5s，再更新选项/Proceed
choose 0 点击后只等了 300ms 就读状态，读到了“过渡中的旧按钮



额外的，当前项目里“猜时长/轮询”是系统性问题，不是单点问题
规划破坏性改动，考虑如何做确定性交互？
