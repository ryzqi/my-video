---
name: voice-timing
description: 仅显式工具实测介绍流程。按句生成中文配音及真实字级时间轴，核对读音词表、声波裁剪、强制对齐与字幕覆盖，输出 voice_index.json 和 captions.json。
---

> 「普通人生活研究所」账号内容走 `life-video-pipeline`，不使用本技能的工具实测默认规则。

# 配音与对齐

输入 script.json、storyboard.json、config/voice-lexicon.json，以及人工登记的 input/<content_id>/pronunciation.json。

```sh
node src/cli.ts voice --run "<目录>"
node src/cli.ts align --run "<目录>"
```

配音用 CosyVoice3，默认 CUDA 半精度。对齐用 FunASR fa-zh，默认 CPU。两个阶段在 uv 管理的项目根 `.venv` 中运行；device_fallback 指定同一模型的回退设备。环境准备见 README.md。

## 操作与证据

1. 一个 line_id 对应一段音频 V01…，配音段与分镜场景一一对应。
2. approved_text 保留批准原文，用于字幕；speech_text 应用读音覆盖及 reading_rules 的数字/版本归一，记录 readings_applied 与 pronunciation_review.json，不把朗读形式写回批准字幕。
3. 多音字按“词、字、带声调数字拼音”登记 polyphones，例如“差旅 / 差 / chai1”。朗读文本用字⟪拼音⟫，适配器转换为模型 token；不支持注音或音节无法表达时停止。
4. 英文默认按原样朗读，不要求登记读音；只有要改成别的读法（例如把 MIT 念成 M I T）时才在 config/voice-lexicon.json 或 input/<content_id>/pronunciation.json 里覆盖。数字与版本号**先按 `reading_rules` 自动定读法**（百分数、小数/版本号、长数字串、年份、日期、普通数量各自有固定规则），推定结果连同 `rule_id` 写入 `voice/pronunciation_review.json`；**只有规则也判不了的孤例才写进 `voice/unknown_pronunciation.json` 并 BLOCKED**（目前只剩“孤立四位数字”，它既可能是年份也可能是数量）。默认不要为了几个数字去问人：先配音，再拿 `pronunciation_review.json` 一次性复核。
5. voice 按声波包络测量发声区间，按 config.content.audio_trim 裁剪并保留前后余量和淡入淡出。原音频在 voice/raw/，结果在 voice/tts_result.json。对齐字末可能早于真实发声结束，不能用于裁剪。
6. align 使用批准文本做强制对齐；不完整或不匹配时停止。记录 audio_duration_s、speech_start_s、speech_end_s、token 时间及残留尾部静音。
7. 从有效字数和实际说话时长重算语速（CP-09），时间轴及逐字字幕取 captions.json。当前语速区间为 4.0～7.5 字/秒、尾部静音上限 0.18s，以配置为准；超速阻断，偏慢给 warning。
8. 自动复核专业术语/数字的读音规则记录、真实声波句尾、停顿、字幕覆盖与 CP-09 语速。换引擎或测量方法后重新标定；修改 speed、精度或参考音后重跑实际配音、对齐和 QA。不要求人工听审。当前 CosyVoice3 的 speed=1.08、instruct 为空。

## 常见故障

- Windows 曾在加载权重时发生访问违例（exit 3221225477）。生产入口已把 OMP/MKL 线程数设为 1。如再现，查看本次阶段日志和可用提交内存。若是显存预检阻断，日志会写明释放多少显存后可以重跑，也可在 `voice` 命令指定 `--device cpu`。
- VD-06（最后一句句尾余量 ≥0.1s）失败：同一句的 TTS 输出是确定性的，重跑不会变；改最后一句措辞后重新配音，不补静音、不拉伸。
- CP-09（4.0–7.5 字/秒）算的是「有效字数 ÷ 真实说话时长」：英文缩写逐字母念要花好几秒却不计字数，逗号多的短句停顿又长，两者都会把单个场景拖到下限以下（实测 `界面有简繁中文，也能切英文和日文。`=3.84、`郡一级边界来自 CHGIS，只限学术非商业使用。`=3.87）。改法是把缩写换成中文表述、把碎句连成长句重新配音，不改 speed、不拖静音；改一句要重跑 voice→align→render→qa（几分钟起步），所以在脚本阶段就按这个口径写句子。

## 交接

输出 voice_index.json、captions.json，契约见对应 schemas。漏句、重复、截断、非单调时间轴、规则也判不了的读音（如孤立四位数字的年份/数量之争）、无法计算语速或不完整对齐须修复后继续。核对 `pronunciation_review.json` 的推定读法与批准文本、读音覆盖是否一致；需要更正时登记覆盖再重跑，不必在配音前逐个确认，也不要求交付前听审。

低语速时先检查句子是否拆得过碎；成片偏短时补内容。修改脚本、声音或时长后重跑受影响的配音、对齐、渲染和 QA。

```sh
node src/cli.ts render --run "<目录>"
node src/cli.ts qa --run "<目录>"
```

字幕布局按需参考 remotion-captions，遵守项目字号、安全区和字数限制。
