# Studio Control 本地工程接口

## 在命令行生成曲风计划

构建会同时生成浏览器与 CLI 共用的 Director 模块。命令只读工程并输出可检查的计划。用同一工程 ID 预览和提交。

```powershell
node scripts/studio-control.mjs styles
node scripts/studio-control.mjs plan-style <工程ID> --prompt "梦幻忧郁的后朋克，保留我录好的旋律" --seed 257 |
  Set-Content -Encoding utf8 'D:\MusicStudio\tools\style-plan.json'
node scripts/studio-control.mjs preview <工程ID> 'D:\MusicStudio\tools\style-plan.json'
node scripts/studio-control.mjs apply <工程ID> 'D:\MusicStudio\tools\style-plan.json' --base <所预览的基准修订>
```

局部生成使用 `--role bass --from 9 --to 16`。小节从 1 开始并包含结束小节。锁定轨和原始手录素材受保护。原始音符的实际改写需要另外明确指定 `--allow-replace yes`，锁定轨仍须在工作台单独解锁。Codex 提交后的差异在 **磁盘修订** 中评审，可使用 **从磁盘刷新** 立即检查。

Codex 或其他本机工具可以读取工作室工程，预览一份 JSON 改动，再写入指定工程的新修订。界面与命令行共用 `D:\MusicStudio\projects\my-songs` 的修订。命令行无需浏览器、网络服务或账号。

## 查看工程和修订

```powershell
Set-Location -LiteralPath 'D:\MusicStudio\app'
node scripts/studio-control.mjs list
node scripts/studio-control.mjs inspect my-project
node scripts/studio-control.mjs history my-project
```

`list` 列出工程、名称和当前修订。`inspect` 输出当前完整工程，包括轨道标识、音符和参数。相同标识在一次编辑过程中分别填入补丁和命令。

## 预览并应用改动

下面示例以修订 `7` 为基础，单独调整一条电钢琴轨的音量和空间。将示例中的两个标识换成 `inspect` 给出的实际值，将 JSON 保存为 `D:\MusicStudio\projects\piano-space-edit.json`。

```json
{
  "projectId": "my-project",
  "baseRevision": 7,
  "edits": [
    {
      "op": "track.set",
      "trackId": "piano-track",
      "set": { "volume": 0.66, "pan": -0.08, "reverb": 0.23 }
    }
  ]
}
```

```powershell
node scripts/studio-control.mjs preview my-project 'D:\MusicStudio\projects\piano-space-edit.json'
node scripts/studio-control.mjs apply my-project 'D:\MusicStudio\projects\piano-space-edit.json' --base 7
```

预览只显示差异。应用时校验工程标识和修订，并保留上一版。若有其他窗口或命令行已提交更新，重新 `inspect` 后重新准备补丁。已打开的界面显示待评审修订，接受后采用磁盘版。

| 操作 | 参数 |
| --- | --- |
| `project.set` | `set` 可含 `name`、`bpm`、`masterVolume`、`loop`、`director` |
| `track.set` | `trackId` 与 `set`。可改音色、声像、音量、静音、独奏或效果 |
| `track.add` | `track` 为完整新轨道对象 |
| `note.add` | `trackId` 与完整 `note` |
| `note.set` | `trackId`、`noteId` 与 `set`。可改 `pitch`、`start`、`duration`、`velocity` |
| `notes.replace` | `trackId` 与整组 `notes` |

音符位置和时长为整数 ticks，每拍 480 ticks。音量、混响和效果值为 0–1，声像为 −1–1。锁定音轨及其音符受保护，解锁在工作台内完成。工程和轨道各用各的标识。

## 导入副本和撤销

```powershell
node scripts/studio-control.mjs import my-new-copy 'D:\MusicStudio\exports\projects\demo.msketch' --base 0
node scripts/studio-control.mjs undo my-project --base 8
node scripts/studio-control.mjs undo my-project --base 9 --to 6
```

`import` 仅写入明确指定的全新标识，完整保留音轨、音符、效果与锁定状态。撤销默认使用上一修订，也可用 `--to` 选择较早版本。撤销写入新修订并保留历史，也会检查锁定音轨。

## 在界面审核 2.1 修订

1. 使用 CLI 预览并提交新版本。工作台前台大约每 2.2 秒检查一次，也会在窗口重新获得焦点时检查。
2. 打开 **磁盘修订** 查看差异，点击 **试听新修订** 播放候选，同时保留当前草稿。接受才切换工程版本。
3. 选择 **接受磁盘修订**。若有未保存编辑，先用 **保留我的版本为副本**。副本写到新的工程标识，原工程的历史可继续打开。
4. 从 **历史记录** 选择要恢复的修订，再按 **恢复修订为新版本**。恢复追加新修订，已有历史可继续追溯。

录音、保存、待评审版本或另一处新修改会触发相应保护。最新状态以磁盘修订号为准。命令行仍以工程标识、基准修订和参数校验约束写入。软件桥接及人工验收见 [2.1 验收报告](QUALITY_21_REPORT.md)。
