# 第三方资源与许可

许可版本来自本项目的 `package-lock.json` 与已安装软件包的 `LICENSE`、`NOTICE` 文件。浏览器发行目录包含运行时软件的完整许可原文与钢琴署名。[随构建附带的许可原文](public/third-party-licenses.txt)

## 三角钢琴采样

**Salamander Grand Piano（Yamaha C5）** 由 **Alexander Holm** 录制，采用 **Creative Commons Attribution 3.0 Unported（CC BY 3.0）** 许可。[Tone.js 镜像的原作者说明](https://github.com/Tonejs/audio/blob/master/salamander/README) · [CC BY 3.0 许可](https://creativecommons.org/licenses/by/3.0/) · [许可原文](https://creativecommons.org/licenses/by/3.0/legalcode)

工作根的 `assets/samples/grand/` 包含 11 个来自 Tone.js 音频镜像的原样 MP3。

- `A0.mp3`、`C2.mp3`、`Fs2.mp3`、`C3.mp3`、`Fs3.mp3`、`C4.mp3`
- `Fs4.mp3`、`C5.mp3`、`Fs5.mp3`、`C6.mp3`、`C7.mp3`

面板在运行时用这些原录音为相邻音高变调，并根据力度调整音量。分发这些 MP3 或分享使用其录音的作品时，保留曲集、录音者、来源和许可链接，有改动时注明。

## 2.1 新增采样

Shinyguitar、Growlybass、Swirly Drums、VSCO 2 CE 和 VCSL 的 31 份原始 WAV 采用 CC0 1.0。每份文件的上游提交、录音归属、源地址、大小和校验值见 [本地资源清单](src/audio/studio21-assets.json)。来源说明与合成近似项目见 [音色技术说明](SOUND_QUALITY_21.md)。

## 浏览器运行时软件

| 软件包 | 锁定版本 | 许可 | 用途 |
| --- | --- | --- | --- |
| `react` | 19.3.1 | MIT | 界面 |
| `react-dom` | 19.3.1 | MIT | 界面渲染 |
| `scheduler` | 0.28.0 | MIT | React 的界面调度 |
| `tone` | 15.1.22 | MIT | 音源、混音、音频时钟及离线渲染 |
| `@tonejs/midi` | 2.0.28 | MIT | MIDI 文件编码 |
| `midi-file` | 1.2.4 | MIT | MIDI 事件读取及标准轨道编排 |
| `array-flatten` | 3.0.0 | MIT | MIDI 编码依赖 |
| `dexie` | 4.4.7 | Apache-2.0 | IndexedDB 持久化，另附上游 NOTICE |
| `standardized-audio-context` | 25.3.77 | MIT | Web Audio 兼容层 |
| `automation-events` | 7.1.19 | MIT | Web Audio 参数自动化 |
| `@babel/runtime` | 7.29.14 | MIT | 传递运行时依赖 |
| `tslib` | 2.9.1 | 0BSD | TypeScript 运行时辅助库 |

## 本地构建与验收

| 软件包 | 锁定版本 | 许可 |
| --- | --- | --- |
| Vite | 7.3.8 | MIT |
| Rollup | 4.68.7 | MIT |
| esbuild | 0.28.2 | MIT |
| TypeScript | 5.9.3 | Apache-2.0 |
| Vitest | 4.1.12 | MIT |
| Playwright 与 `@playwright/test` | 1.65.1 | Apache-2.0 |
| fake-indexeddb | 6.2.8 | Apache-2.0 |
| `@types/node`、`@types/react`、`@types/react-dom` | 24.19.2、19.3.0、19.3.0 | MIT |

构建产物附有 Vite、Rollup 与 esbuild 的上游许可，覆盖生成的浏览器辅助代码。其他开发依赖的完整版本见 `package-lock.json`，其许可文件随 npm 安装保留。

## 2.0 新增依赖

- fflate 0.8.2，MIT。用于打包本机导出文件，许可文本见 `public/fflate-LICENSE.txt`。[上游项目](https://github.com/101arrowz/fflate)
- 原有 Salamander 样本从应用源码移出，集中存放在工作根的 `assets/samples/grand`。采样署名、许可和字节级内容继续保留。
