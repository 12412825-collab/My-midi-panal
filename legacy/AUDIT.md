# 旧版审计 · 2026-11-20

旧项目位于工作区的 `MIDI Studio` 目录。此文件夹中的 `MIDI Studio-pre-v1.zip` 保留其源码和启动器。旧目录继续保留，可用旧启动器回到 17625 端口。旧版浏览器录音位于旧页面原点的 localStorage，源码归档不包含浏览器数据。旧录音可从旧面板逐段导出 MIDI，再导入新工程。

归档 SHA-256 为 `048B1BC380AAC5FD6DCC9EE1CE9AAA42B512607D77436A5DA9F226553A590D68`。

| 模块 | 旧实现 | 已有证据 |
| --- | --- | --- |
| 界面 | 静态 HTML/CSS 与单文件 DOM 控制器 | 右侧浏览器成功加载 |
| Windows MIDI | Web MIDI 初版，后换为 Node 本机 HTTP 与 Python WinMM 消息流 | 枚举到 SMK25 和两个附属端口。原右侧 Web MIDI 授权一直等待。WinMM 回调做过模拟。实体琴键的音符闭环未验证 |
| 音频 | Web Audio 合成，四种音色，力度和延音 | 试听分析器测到 −14 dBFS。电脑扬声器实际听感未验证 |
| 录制、回放 | 单轨演奏事件、时间线与 localStorage 列表 | 代码实现。实体录制和浏览器完整闭环未独立验收 |
| MIDI 导出 | 手写 SMF 0 和时基编码 | 通过构造数据的头、事件、时间校验 |
| 编辑、混音与工程 | 无多轨工程和 Piano Roll 编辑 | 新版重建 |

新版沿用经验证的设计思路，包括明确的输入信号、优先选择 SMK25、力度检测和独立试听。独立目录使用 TypeScript、Web MIDI、IndexedDB 和版本化工程。旧版 Python 桥接不进入 V1。
