# Music Director

Music Director 把中英文描述或内置曲风转成独立于界面的 StyleSpec。它在本地运行，可把同一份 JSON 交给界面和工程命令使用。

## 从一句话到可检查的计划

输入「阴郁、朦胧、稍快的后朋克。清亮 Chorus 吉他、朦胧失真吉他，贝斯突出。和弦：Em – C – G – D。」得到如下计划。

- 曲风采用 Post-Punk，附 Dream Pop / Shoegaze 的空间特征。
- 「稍快」是输入意图。具体 BPM 从曲风建议值 132 上调 5 BPM，并限制在建议区间 120–145。
- 情绪、明确和弦和效果诉求记入 `provenance.explicit`。具体拍号、曲式、未指定音色、声部角色和混音初始值记入 `provenance.inferred`。
- 当前生成器使用 4/4。对明确提出的其他拍号在 `provenance.warnings` 中说明。
- 参考描述转换成一般性的音乐方向和混音意图，内置主题旋律、律动和段落均为原创。

## 三种彼此独立的配置

| 配置 | 内容 | 操作影响 |
| --- | --- | --- |
| Instrument Preset | 一件乐器的声源与效果默认值 | 切换单轨音色及关联效果 |
| Style Recipe | BPM、调式、和弦、律动、角色及其权重和混音建议 | 预览并生成所选曲风的编曲 |
| Arrangement Template | 各段落的起止小节、强度及参与角色 | 控制角色进入、退出、过门和强弱 |

StyleSpec 有版本号。其余字段按音乐用途组织。

| 字段 | 内容 |
| --- | --- |
| `recipeId`, `genre`, `subgenres`, `moods`, `energy` | 来源、体裁与表现意图 |
| `bpm`, `tempoRange`, `meter`, `key`, `mode`, `chords` | 速度、拍号及每小节和声 |
| `groove`, `swing`, `humanize`, `bassMode`, `harmonyPattern`, `density` | 节奏、律动、密度及声部写法 |
| `bars`, `arrangement`, `sections` | 段落与角色进入方式 |
| `parts[]` | 角色、音色预设、编曲意图权重、独立的 dB 增益、声像、混响及效果覆盖 |
| `referenceAesthetic`, `constraints`, `provenance` | 参考方向、保护策略、明确与推断字段、警告 |

`validateStyleSpec` 在浏览器和 Node 端共享。它校验类型、范围、可解析和弦、音效控制范围、权重合计和完整段落。生成器随后校验单轨音色标识是否在音色库中。

StyleSpec 支持四种调式、常用三和弦、六和弦、七和弦、九和弦、挂留、加九、减与增和弦、斜线低音，以及常用的罗马级数输入。明确输入的和弦优先于曲风默认。解析是规则驱动的，复杂和声可在 JSON 预览中直接编辑。

相关设计参考包括可复用的编曲规格和分段设计。实现保持在本地 TypeScript 项目里。 [music-composition-skills](https://github.com/jtydhr88/music-composition-skills) · [JJazzLab](https://github.com/jjazzboss/JJazzLab)
