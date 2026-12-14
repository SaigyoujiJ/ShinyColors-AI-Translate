# ShinyColors-AI-Translate

个人自用的《偶像大师 ShinyColors》AI 剧情译文源，供上游汉化插件 `biuuu/ShinyColors` 通过 `ai_host` 读取。

- 只包含**我自己翻译的 AI 剧情译文**，不覆盖上游人工译文，也不包含界面词典。
- 每日自动增量同步：新增剧情自动补上，已删除的自动清理。
- **已被上游人工译文覆盖的剧情会自动过滤并删除**，不会盖掉人工汉化。

## 一键启用

点击下面的链接打开一次游戏页即可自动写入本地配置：

https://shinycolors.enza.fun/#ai_host=https://ai.imassc.page;auto=on

它只会做两件事：把 `ai_host` 指向本仓库，并开启自动机翻。`www.shiny.fun` 的人工译文与界面汉化不受影响。

## 一键取消 / 切回原版

- 切回上游默认 AI 源：https://shinycolors.enza.fun/#ai_host=https://ai.shiny.fun
- 清空 AI 译文源：https://shinycolors.enza.fun/#ai_host=
- 同时关闭自动机翻：https://shinycolors.enza.fun/#ai_host=;auto=off

## 说明

`custom-llm` 分支的插件默认使用本源。

数据结构与上游一致：`story.json` 是 `[[剧情路径, CSV 文件名], ...]`，`story/<hash>.csv` 为 `id,name,text,trans` 格式，末尾带 `info` 与 `译者` 两行。

## 致谢

感谢上游 [biuuu/ShinyColors](https://github.com/biuuu/ShinyColors) 提供的汉化插件与数据结构。
