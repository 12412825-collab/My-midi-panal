# 开源组件审计

审计了用户指定的上游项目和当前 V1 依赖。保留 React、Vite、Web MIDI、Tone.js 时钟和已有的 MIDI 文件编解码。新增的小型 ZIP 依赖用于创作包。系统不安装大型音色库、Rust/Java 应用或付费模型。

| 仓库 | 接口、运行及许可 | 本项目决定 |
| --- | --- | --- |
| [jtydhr88/music-composition-skills](https://github.com/jtydhr88/music-composition-skills) | MIT 的 Codex/Claude Agent 技能集合，使用编曲、和声、风格和制作规则文档，本身不提供可直接接到浏览器的 MIDI 引擎 | 参考先识别目标，再拆成明确的节奏、和声、配器和混音决策。保留独立可执行 StyleSpec |
| [SJY051/music-composition](https://github.com/SJY051/music-composition) | Agent 的模块化音乐资料与脚本。文档及资产 CC BY 4.0，脚本 MIT | 参考将模糊描述变成具体音乐意图。未复制资料或脚本 |
| [Tonefold](https://github.com/vkfolio/tonefold) | GPL-3.0。Rust 核心分离理论、生成、MIDI 和渲染，独立 CLI，Node 20+ 运行对话侧车，桌面/插件另带构建链 | 参考一个工程模型、轨道保护、编曲计划和 CLI 文件交换。保留 TypeScript/Web Audio，避免引入第二套应用 |
| [music-skill](https://github.com/owoevan-dev/music-skill) | MIT Agent 技能。先写可编辑音符，再做校验、采样器演奏、混音和分轨，采样各自带许可 | 参考可编辑谱面和可单独验证的分轨导出。未安装其渲染运行时或音色库 |
| [Tonal](https://github.com/tonaljs/tonal) | MIT JavaScript/TypeScript 纯乐理模块。通过 `Chord.get`、`Scale.get`、`Note` 与和弦进行接口读取和声结构 | 通用爵士和声扩展的候选。当前有限的和弦集合、调性估计、声部距离及音域规则已有确定性测试 |
| [JJazzLab](https://github.com/jjazzboss/JJazzLab) | LGPL-2.1，Java 桌面程序及独立 Toolkit JAR。和弦符号与 rhythm/variation 生成完整乐队伴奏 | 借鉴和弦、风格、段落密度相互分离。暂不将 JAR 带入本机 Web 服务 |
| [SpessaSynth Lib](https://github.com/spessasus/spessasynth_lib) | Apache-2.0。浏览器 Web Audio 包装，使用 SoundFont/DLS 播放 MIDI，需要配音色银行与浏览器音频处理环境 | 可经独立音源适配器接入。当前保留原调度器和已有音色，待选择许可清晰且大小合适的 SF2 再验证 |
| [SpessaSynth Core](https://github.com/spessasus/spessasynth_core) | Apache-2.0，支持 WebAssembly 的 JS 运行时。解析、合成和 SF2/SF3/DLS 转换，可与 UI 解耦 | 候选是共用既有单一调度时钟的音源适配器；暂未安装 |
| [Tone.js](https://github.com/Tonejs/Tone.js) | MIT。浏览器 Web Audio 框架，Context 工作线程时钟、乐器和效果 | V1 已使用，保留工作线程统一时钟。实时与离线效果使用共享图 |
| [Tonejs/Midi](https://github.com/Tonejs/Midi) | MIT。`Midi` 读写 header、track、多音符与 tempo，基于 midi-file | 继续使用已有 MIDI 文件接口，兼容警告由逐事件检查提供 |
| [Strudel 项目文档](https://strudel.cc/technical-manual/project-start/) | AGPL-3.0。浏览器动态音乐模式，可将模式变换与声音接口分开。Codeberg 仓库抓取受限，许可证和用法由官方文档核对 | 参考节奏模式在小节间的变化，不分发其代码 |
| [fflate](https://github.com/101arrowz/fflate) | MIT，JavaScript ZIP，创作包使用 `zipSync`，WAV 以存储模式写入 | 新增此一个生产依赖。附随 npm 包内的许可 |

已有的 Salamander 钢琴采样仍以 CC BY 3.0 分发。实际文件、字节数、SHA-256 和来源见工作根的 `assets/manifest.json`。没有安装 SoundFont，因此音色目录不包含 GM 银行。Clean Chorus Guitar 和 Fuzz Guitar 是实际不同的合成/效果配置，其听感不代表真实电吉他演奏的多层采样。
