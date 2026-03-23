当前的总结只是输出文本到result上


我希望能自定义总结prompt

但又不希望把他塞到系统提示词里

更加希望的是一种工作流，当复盘阶段

agent需要：根据复盘prompt，以及当前上下文，以及数据库/knowledge下的各个文件，txt,md,等，总结游戏要点，写入到insightmd中（当然，insight中也有他之前总结的东西）