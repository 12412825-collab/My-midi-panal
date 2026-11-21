# 2.1 音色与混音测量

## 音色设计

| 音色 ID | 声音来源与处理 |
| --- | --- |
| `studio-grand` | Yamaha C5 Salamander 钢琴录音。保留高频和较宽的触键力度范围。 |
| `jazz-grand` | 与古典钢琴共用音源，搭配更圆的响应、较长的释放和轻微削减低频。 |
| `warm-ep` | Rhodes 风格 FM 合成。轻弹保留近似正弦的基音，重弹增加短促的簧片泛音。 |
| `clean-guitar` | Shinyguitar 磁拾音器干声，经过轻度箱体频段整形，保留拨弦瞬态。 |
| `chorus-guitar` | 干声加两路反向调制的立体声短延迟，以及低量附点回声。 |
| `overdrive-guitar` | 中等驱动的软削波和较收敛的箱体高频，保留轻重动态差异。 |
| `fuzz-guitar` | 深驱动、独立箱体频段、小量合唱与附点延迟，适用于 Shoegaze 长音与和弦层。 |
| `round-bass` | Growlybass Squier Jazz Bass 直录，保留低音基频和可辨识的起音。 |
| `upright-bass` | VSCO 2 CE 单人低音提琴拨弦采样，音域外使用合成拨弦回退。 |
| `post-punk-drums` | VCSL 双力度底鼓、军鼓、踩镲及开镲，其他 GM 鼓键使用专用合成音。 |
| `jazz-brushes` | 轻量爵士鼓组，包含 Swirly Drums 的真实刷奏军鼓与轻量底鼓、踩镲录音。 |

`studio-grand` 与 `jazz-grand` 同属古典与爵士钢琴一项，表中列出十类目标的十一种可试听设置。旧工程中的 `muted-guitar`、`pulse-bass` 等 ID 仍可用。插件级吉他箱体卷积、完整琴弦键位映射和多麦鼓组超出了这套轻量音源的范围。

吉他与低音按最近根音选择采样，根音相同才比较力度层。过大的移调会改用合成音。导入内存时移除直流偏移、定位起音并做极短淡入淡出。吉他削波采用过采样，并在削波后截除不必要的低频和高频。预设补偿使用小幅固定增益，在轨道推子前平滑切换。推子数值保持原样。不同音高、力度和整曲混音仍可能有响度差异。

已对有音高的新增波形做周期与频谱核对。Growlybass 上游 SFZ 把这组贝司琴弦映射在实际基音的高八度。此工作室按基音标为 MIDI 25、28、33，清单同时保留上游键位及计算出的微调音分。立式低音和吉他也有小幅校音，保留每次真实录音的自然起音变化。

## 资产与许可

新增的 31 个 WAV 共 19,289,816 字节，仅存放在 `D:\MusicStudio\assets\samples\studio21`。程序按白名单在本地加载。逐文件源地址、录音作者、固定提交、字节数和 SHA-256 见 `src/audio/studio21-assets.json`。原始文件按原样保存，调音处理在内存进行。个别文件或整组采样不可用时，实时演奏与导出均保留合成回退。

- Alexander Holm 的 Salamander Grand Piano 继续使用 2.0 已校验的 11 个 MP3，归属 CC BY 3.0。[原作者说明和许可](https://github.com/Tonejs/audio/blob/master/salamander/README)
- Shinyguitar 磁拾音器采样保持 CC0 1.0，记录者和制作者为 D. Smolken 与 Karoryfer Samples。根音与力度层来自上游 `electric_one.sfz`。[固定版本许可](https://github.com/sfzinstruments/karoryfer.shinyguitar/blob/57243cca85277dbcc120ce17c6178032f93c80f3/LICENSE)
- 电贝司使用 Karoryfer Samples 的 Growlybass 直录。三种根音各两层，音域外回退到合成器。[固定版本许可](https://github.com/sfzinstruments/karoryfer.growlybass/blob/4f483268fc66b5a6d5781d421c0d11b8d08d3fc6/LICENSE)
- 立式原声低音使用 Versilian Studios 与 Ivy Audio 的 VSCO 2 CE CC0 1.0 拨弦录音。[固定版本许可](https://github.com/sgossner/VSCO-2-CE/blob/440300901dfe9275fd84e0b7763af1f8443ae62e/LICENSE)
- 摇滚鼓组使用 Versilian Community Sample Library 的 CC0 1.0 打击乐录音。保留源项目及录音贡献者署名。[固定版本许可](https://github.com/sgossner/VCSL/blob/c1ea7bcc3c7309650ab0da9d15c9cd1fbc4a4c7e/LICENSE)
- 爵士军鼓使用 Karoryfer Samples 的 Swirly Drums CC0 1.0 主顶麦录音两层。未经采样的爵士鼓键也可用。[作者说明](https://shop.karoryfer.com/pages/free-swirly-drums) · [固定版本许可](https://github.com/sfzinstruments/karoryfer.swirly-drums/blob/c40dafe0011cb2e54c0c220ff0fa308a11fc60f5/LICENSE)
- 调研了 MuseScore 的 MS Basic GM SoundFont、FreePats 的 FSBS 和 jRhodes3c。GM 音库需要额外的 SF2/SF3 播放和映射，FSBS 大包不符合逐个样本控制体积的设计。jRhodes3c 的录音许可带非商业限制。因此 Rhodes 选用原创 FM 模型，保留商业作品工作流的素材清晰度。[MuseScore 音源文档](https://handbook.musescore.org/sound-and-playback/soundfonts) · [FreePats FSBS](https://freepats.zenvoid.org/ElectricGuitar/clean-electric-guitar.html) · [jRhodes3c 许可](https://sfzinstruments.github.io/pianos/jrhodes3d/)

## 混音分析

- 主混音在 48 kHz 离线渲染。用 K 加权的两个数字滤波器、400 毫秒测量窗和 75% 重叠测量整合响度，再应用 −70 LUFS 绝对门限和 −10 LU 相对门限。立体声左右权重均为 1。界面为近似综合 LUFS。使用 997 Hz 参考音检验；采样峰值、RMS、样本满量程计数单独计算。[ITU-R BS.1770-5 算法](https://www.itu.int/rec/R-REC-BS.1770-5-202311-I/en)
- 频段重叠比较同一时间窗中各轨的低频、低中频、中频和高频。在多个共同有声窗内检测接近的频段能量，并指出涉及的轨道。频段部分最多使用开头 32 秒和前 12 条可听轨。响度和峰值涵盖完整工程。
- 建议的目标约为 −16 LUFS，同时保留约 −1.25 dBFS 样本峰值余量。候选方案只做少量主增益、轨道增益、亮度或温暖度调整，并重新离线渲染比较。锁定轨的设置与音符保持原样。当前混音达到目标的程度取决于音乐内容、锁定轨和可调增益。
- 频段重叠是逐轨参考，适合找出试听位置。它不能诊断相位抵消，也没有测量采样间真峰值。完整混音及分轨仍按 44.1 kHz 立体声 PCM16 导出。

## 验证方法

单元测试覆盖 997 Hz 音、静音、实际样本满量程、锁定轨、参考峰值余量、根音和力度选择。Edge 参考音色回归用固定音符、相同力度序列、轨道推子和声像渲染十一份分轨。检查每个 WAV 的格式、帧数、实际非零正负波形、峰值和 RMS，并用 PCM 校验和和侧声道能量区分吉他处理。扬声器、真实表演的手感和音色审美仍需实际试听。
