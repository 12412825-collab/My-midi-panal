# MIDI Sketch Studio 架构

## 2.0 增量

`scripts/paths.mjs` 负责工作根与隔离数据根。生产服务只绑定 127.0.0.1，同时提供应用静态文件、白名单采样、工程和导出。开发服务挂载同样的资源和工程处理器。V1 工程存储兼容解码仍保留，本节的磁盘存储取代下文的 V1 IndexedDB 正式保存模式。

`scripts/storage.mjs` 和 Studio Control 共享同一文件仓库及 `project-codec.mjs`。工程版本实体通过 NTFS 原子提交和基准修订比较保留历史。网页的变更操作要求正确的同源信息，CLI 操作直接使用磁盘仓库。预览与应用分开，保护锁定轨及长时间未刷新的编辑视图。

`src/director/` 处理本地曲风文本、验证、和声分析与按种子编曲。项目延用兼容 V1 的工程格式，在新增元数据中保存 StyleSpec 和生成信息。应用时先预览，后提交一次完整快照。

施加在实时轨道上的宏和离线导出共用混音图。Pitch Bend 和 CC1 影响实时监听。AI 创作包的混音与各分轨从第 0 帧起步，保留统一长度和尾音。文件通过同源接口保存到配置的工作盘。浏览器继续保存少量 UI 偏好和未迁移的 V1 IndexedDB。

## 模块

| 模块 | 入口 | 职责 |
| --- | --- | --- |
| MIDI Device Manager | `src/device.ts` | 请求 Web MIDI 权限，优先选 SMK25，管理单个输入订阅、手动切换及重连 |
| Project and Track Model | `src/project/model.ts` | 单一版本化工程结构、轨道、音符、拍点换算和原创建议伴奏 |
| Recording Engine | `src/project/recording.ts` | 解析 MIDI 事件，配对音符，在延音松开和录制结束时闭合音符 |
| Audio Engine | `src/audio/engine.ts`、`voices.ts` | 用户手势启动单个实时 AudioContext，管理采样、合成音色、力度、延音和资源生命周期 |
| Transport | `src/audio/playback.ts` | 编译轨道事件，驱动播放、暂停、停止、循环、节拍器和预备拍 |
| Mixer | `src/audio/mix.ts`、`src/ui/StudioView.tsx` | 每轨音量、声像、混响和独奏/静音路由，主总线和电平显示 |
| Piano Roll | `src/ui/PianoRoll.tsx` | 音符选择、绘制、拖动、改长、力度和量化。可视区筛选音符 |
| Persistence | `src/project/storage.ts` | Dexie 管理 IndexedDB 的工程表和活动工程键。导入备份时验证版本、字段和数值范围 |
| MIDI / WAV | `src/project/midi.ts`、`src/audio/wav.ts` | 标准 MIDI 编解码、兼容提示、离线混音和 PCM16 编码 |
| Application | `src/App.tsx` | 处理操作、历史与持久化队列，连接引擎和 React 视图 |

## 时间、录制和调度

工程固定 480 PPQ 和 4/4。音符起点及时长都是整数 tick。音乐速度由 BPM 决定，四分音符时长为 60/BPM 秒。截止时间、循环边界和鼓机步进都使用同一时基。输入事件落在录音对应的音频时钟位置，提交时取整到 tick。浏览器报告的硬件事件时间用于补偿短暂的派发延迟。

Tone.js 的 Context 提供工作线程时钟。调度器以 AudioContext 当前时间和固定的秒/tick 比例，提前约 115 毫秒提交 Web Audio 节点起止时间。React 的动画帧只读取游标和录制预览。暂停和停止会取消待播放节点，关闭实时监听音符并清空延音。调度事件按轨道分开，即使音高相同也各自发声。实时和离线共用音色与混音图。

录制使用 MIDI 通道与音高配对，处理力度为 0 的 Note On、复音、重复同音和缺失 Note Off。延音在监听时保留声音，在工程中体现为音符长度。设备中断会收尾当前录音。开始录制可先播放四拍预备节拍，录制是线性追加，播放循环可独立启用。

## 状态和恢复

工程对象是编辑、回放、备份及导出的共同输入。编辑先提交内存快照，再按顺序写入 IndexedDB。活动工程 ID 控制刷新恢复。撤销和重做使用最多 50 个内存快照，混音滑块的连续修改会合并。工程备份文件是带 `version: 1` 的 JSON，未来版本可按版本显式迁移。

独立于旧版的本地页面绑定 127.0.0.1。生产服务只提供构建文件和健康检查。浏览器以站点权限访问 MIDI，工程库只存浏览器本地。现有旧工程由归档保留，可用旧面板导出 MIDI 转入新工作室。
