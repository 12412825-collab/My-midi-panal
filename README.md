# MIDI Sketch Studio 2.0

Windows 本地音乐工作室。用 SMK25 或屏幕琴键录制，按中文或英文描述生成编曲，之后在钢琴卷帘中编辑并导出。

双击 `D:\MusicStudio\Start-Studio.bat`，或在 Edge 打开 [本地工作室](http://127.0.0.1:17626/)。需要 Node.js 22.12 或更新版本。已有构建和音色可离线使用。第一次从源码构建时，安装依赖需要联网。

## 在工作室里创作

1. **Play**。首次连接时在 Edge 点击 **连接 MIDI** 并允许访问。选 `SMK25` 或 `SMK25V2`，使用 **测试声音** 检查音色和电平。没有设备时可使用屏幕琴键，或键盘 `A W S E D F T G Y H U J K`。**MIDI Learn** 会用你实际转动的旋钮或按下的 Pad 建立绑定。
2. **Compose**。录制一段旋律后打开 **Music Director**。输入所需曲风，点击 **解析描述** 查看建议和默认值。选定旋律轨、和弦候选和生成范围，再预览、试听并应用。可比较三套贝斯方案。应用会保存一份新修订，已锁定素材会保留。
3. **Mix & Export**。设置音色、Tone、Space、Character、Dynamics，或打开高级效果。可以测量电平、使用建议混音和 A/B 对比。用导出菜单保存 MIDI、WAV、分轨和可恢复工程。

**Dreamy Post-Punk Demo** 和 **Jazz Trio Demo** 可在工程菜单打开，Music Director 内也可生成新副本。两首示例的可编辑工程在 `D:\MusicStudio\projects\demos`，试听 WAV 和 AI 包可在 `D:\MusicStudio\exports` 找到。

按空格播放或暂停，`R` 录制，`Esc` 停止，`Ctrl+Z` 撤销。默认预备拍为一小节。可直接拖动音符，拖边缘改变长度，选中后改力度，或显式选择 1/4、1/8、1/16 量化。

## 工程、磁盘和 Codex

完整修订保存到 `D:\MusicStudio\projects\my-songs`。每次成功保存产生一个可恢复版本。若要迁移旧浏览器工程，在此前使用的同一 Edge 配置中打开原地址。通过工程菜单选择 **查找 V1 浏览器工程**，再将所需的工程复制到工作盘。旧数据会保留。也可导入既有 `.msketch` 或 `.mid`。

Codex 可以通过本地命令读取项目，用自然语言生成曲风计划，预览后按修订写入，再查看历史和撤销。若界面已经打开，只需在工程菜单点 **从磁盘刷新** 读入 CLI 修改。详见 [Studio Control](STUDIO_CONTROL_API.md)。

**保存 AI 创作包** 会把当前 MIDI、音符素材、混音、等长分轨、StyleSpec、段落、项目和英文提示写入 `exports\ai-packages`。如需交给外部工具，由你自己选择文件。外部生成可能改变音符及节奏。后续可把 MIDI 导回工作室，把音频在支持音频轨的工具里依同一首拍对齐。

## 没有听到声音

先点击 **测试声音**，观察主电平，并检查轨道静音、独奏、推子与 Edge 扬声器。若屏幕琴键有声，但 MIDI 输入栏不更新，检查身边 Edge 的站点 MIDI 授权、端口选项及 USB/蓝牙连接。若蓝牙设备在 Windows 出现但 Edge 列不出来，可试 USB 直连。实体步骤在 [测试报告](TEST_REPORT.md)。

## 项目信息

- [D 盘存储与迁移](STORAGE_REPORT.md)
- [架构](ARCHITECTURE.md) · [开源审计](OPEN_SOURCE_COMPONENTS.md) · [第三方许可](THIRD_PARTY_NOTICES.md)
- [曲风引擎](STYLE_ENGINE.md) · [曲风配方](STYLE_RECIPES.md) · [编曲引擎](COMPOSITION_ENGINE.md) · [音色与混音](MIXING_DEFAULTS.md)
- [Studio Control](STUDIO_CONTROL_API.md) · [测试报告](TEST_REPORT.md) · [已知限制](KNOWN_LIMITATIONS.md)
- [开发记录](DEVELOPMENT_LOG.md)

开发命令可在 `D:\MusicStudio\app` 运行。启动器使用项目的 D 盘缓存，手动执行 npm 时也可设置该缓存。

```powershell
$env:npm_config_cache = 'D:\MusicStudio\caches\npm'
npm.cmd ci
npm.cmd run build
npm.cmd run serve
```
