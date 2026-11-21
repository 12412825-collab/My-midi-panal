# D 盘迁移与存储报告

## 2.1 增量位置

2.1 使用原 `D:\MusicStudio` 工作盘和 `http://127.0.0.1:17626/`。原迁移结论、Git bundle 和 C 盘回退项目见下方历史记录。

| 内容 | 位置与说明 |
| --- | --- |
| 新采样 | `D:\MusicStudio\assets\samples\studio21`，31 个 WAV，19,289,816 字节。加上原钢琴的 11 个 MP3，总计 20,086,913 字节。42 个文件均通过离线 SHA-256 校验 |
| 验收产物 | `D:\MusicStudio\exports\quality-2.1` 共 103 个文件，含 40 份 WAV、22 份 MIDI、22 个可恢复工程、4 个 AI 包和测量、发布记录 |
| 对照工程 | 已追加 4 个 `quality-21-...` 项目及各自两份修订。原 Demo 的路径、字节校验值与活动工程指针保持原值 |
| 测试数据 | 验收渲染使用 `D:\MusicStudio\caches\test\quality-...` 隔离工程与临时导出，生产目录只接收验收产物及显式发布的比较副本 |
| 回退副本 | `D:\MusicStudio\backups\runtime-v2.0.0` 含旧源码与其正式构建，`studio-source-v2.0.0.zip` 含旧 Git 标签的源码快照。`midi-sketch-v21.bundle` 保存 2.1 的 Git 历史 |

正式工程仍按 `projects\my-songs\<id>\revisions` 追加。前台可审核 CLI 新修订、试听、接受、保留副本和恢复历史。17626 已使用 D 盘启动器在后台启动 2.1，健康检查、首页和样本请求返回成功。本次实测产物、资源体积、旧 Demo 批次哈希和回退点见 [2.1 验收报告](QUALITY_21_REPORT.md)。

## 核查结果

原工作区是 `C:\Users\Sichang Yang\OneDrive\文档\ChatGPT\LLM学习\MIDI Sketch Studio`。发现的是 React/TypeScript/Vite 项目，使用 Web MIDI、Tone 工作线程时钟、Web Audio 乐器与离线 WAV、@tonejs/midi 及 midi-file、Dexie 和 IndexedDB。V1 提供音符编辑、录制、混音和文件导出。开始时 Git 工作树干净，`v1.0.0` 指向 `bbce307`。在运行的 17626 服务来自原 C 盘项目的 `scripts\serve.mjs`，无头 Edge 重新验证了四轨及可见钢琴卷帘。D 盘可写，审计时有 420,682,854,400 字节可用空间（约 392 GiB）。

先将完整 Git 历史归档到 `D:\MusicStudio\backups\midi-sketch-v1.bundle`，再复制仓库与依赖。bundle 经 `git bundle verify` 验证。SHA-256 为 `22C51F33BEBE818F90EFB9FC75516377B4E9943CA43B72C7C5ACE12CD8AD31A6`。C 盘原目录和原先的浏览器数据都保留。D 仓库有 `pre-v2-migration` 回退点。

## D 盘路径

| 内容 | 安装和保存位置 |
| --- | --- |
| 一键启动 | `D:\MusicStudio\Start-Studio.bat` |
| 源码、Git、依赖、构建 | `D:\MusicStudio\app` 下的 `.git`、`src`、`node_modules`、`dist` |
| 采样 | `D:\MusicStudio\assets\samples\grand`，11 个 MP3，共 797,097 字节，全部与 V1 副本 SHA-256 一致 |
| 资源目录与许可 | `D:\MusicStudio\assets\manifest.json`。Salamander Grand Piano 为 CC BY 3.0。SoundFont 和模型均未安装 |
| 用户工程 | `D:\MusicStudio\projects\my-songs\<id>\revisions`，每次成功保存追加 JSON 修订 |
| 打开的工程 | `D:\MusicStudio\projects\active.json`，记录当前工程标识 |
| 示例 | `D:\MusicStudio\projects\demos`，也可在工作室中生成可编辑副本 |
| 导出 | `D:\MusicStudio\exports\midi`、`wav`、`stems`、`ai-packages`，工程导出在 `exports\projects` |
| 缓存和测试 | `D:\MusicStudio\caches\npm`、`caches\audio`、`caches\test`。Playwright 报告、trace 和测试工程按运行隔离 |
| 服务日志 | `D:\MusicStudio\logs\studio.log`，仅记录启动和服务错误，不写入音乐内容 |
| Git 备份 | `D:\MusicStudio\backups`。D 仓库另有迁移前及 2.0 Git 检查点 |

路径集中在 `app/scripts/paths.mjs`。目录整体搬移后，启动器从自己的位置定位 `app`。可用 `STUDIO_ROOT` 指定其他工作根，用 `STUDIO_DATA_ROOT` 隔离测试数据。启动器设置进程级 npm 缓存，无全局 npm 修改。资源校验可运行 `node scripts/install-assets.mjs --offline`。联网安装只下载缺失文件，检查字节和 SHA-256，并逐个报告进度。缺少采样时可使用内置合成钢琴。相同资源不会重复下载。

## 工程迁移、恢复和清理

浏览器按源和用户配置区分 IndexedDB。2.0 的正常保存、MIDI、WAV 与 AI 创作包直接写入工作盘。清理浏览器数据不会移除磁盘上的工程。V1 的 IndexedDB 仍属于原浏览器。要迁移，请在原来同一个 Edge 配置中，打开相同的 127.0.0.1:17626，并使用 **工程菜单 → 查找 V1 浏览器工程 → 复制到工作盘**。也可在 V1 导出 .msketch 后导入。重名版本采用新标识，源工程保留。

磁盘写入以修订号防止相互覆盖。Studio Control 的历史或撤销可恢复已有快照，撤销也生成新修订。磁盘失败会出现在状态栏。CLI 修改后可从工程菜单刷新磁盘版本以采用新修订。工程和浏览器数据的迁移与复制均需要用户操作或相应的文件授权。

C 盘仍有 Windows、Node.js、浏览器配置、Web MIDI 权限、少量偏好和系统临时文件。为回退保留了完整的 C 盘旧项目和它原有的依赖/缓存。确认不再需要回退后，可单独审核旧 C 路径的 `node_modules`、`.npm-cache`、`dist` 和旧测试报告。不要直接删除旧仓库、浏览器用户配置、唯一的工程或录音。D 盘的测试运行目录、可重建 npm 缓存和旧服务日志可按需清理。D 盘的 `projects`、`exports`、`backups`、`assets` 和 `app\.git` 含作品、原始数据或回退历史，应保留。

## 实机文件与端口验证

- 右侧原地址保留。正式 `127.0.0.1:17626` 已由 D 盘 `Start-Studio.bat --no-browser` 启动。使用无头 Edge 检查正式构建。启动器的默认打开桌面窗口动作留给用户操作。
- 资源端点返回 11/11 本地钢琴采样，浏览器解码成功。项目保存及 WAV/MIDI/两份带分轨的 AI 创作包均已生成于 D 盘。
- 两个先后启动的隔离实例都从磁盘打开同一测试工程的第 4 修订和 6 条轨道，不依靠浏览器缓存。Codex CLI 完成从描述到编曲计划、预览、写入修订、修改贝斯与吉他混响和撤销。
- Windows 当前识别 SMK25V2 蓝牙 MIDI IN 与 OUT。旧 WinMM 枚举这次未返回输入端口。软件的模拟 MIDI 回归通过，实体 Edge 权限、按键、旋钮和听感等待人工确认。
