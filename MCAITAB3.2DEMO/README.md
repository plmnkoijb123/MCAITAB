# 像素世界 3.2 · 普通模式 Demo

- 文件：`MCAITAB-3.2普通模式Demo.html`
- 许可：Demo 采用 `DEMO-LICENSE.md` 中的有限试玩许可；项目其余部分 All Rights Reserved（保留所有权利），见 `LICENSE`。第三方组件许可仍按其原始 MIT 许可，见 `THIRD_PARTY_NOTICES.md`。

## 直接玩

双击 HTML 即可离线游玩。Demo 的整个页面（HTML/CSS/JS/Three.js/内置程序化音乐）均已整页加密并完全内置，运行时不依赖 CDN 或外部 MP3。Demo 只保留普通模式，没有卡密、其他模式、开发者工具和插件系统。

## 联机

Demo 保留联机，并且只加载 `mods/online.js`：

- 从完整分发版运行 `启动服务器.bat` 或 `node server.mjs` 后，在浏览器打开该服务器的 `/demo` 地址；或
- 先打开 Demo，再从“多人游戏”或“服务器与地址”填写服务器地址并连接。

连接后主菜单会自动变成“进入服务器世界”，进入时会自动读取/建立服务端世界；同一房间玩家共享世界种子与快照，实时同步位置、方块改动和聊天。多人面板可以选择皮肤，游戏内左下角的玩家位置面板会显示在线玩家的坐标和维度。

本 Demo 小包不包含服务器文件；需要服务器时请使用完整分发版。

## 文件清单

- `MCAITAB-3.2普通模式Demo.html`
- `LICENSE`
- `DEMO-LICENSE.md`
- `THIRD_PARTY_NOTICES.md`
- `README-Demo.md`
