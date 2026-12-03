# third_party/ —— 第三方运行时源码

这里的代码**不装进 site-packages**，由引擎适配器运行时注入 `sys.path`（见 `scripts/voice/engines/_contract.py` 的 `add_engine_import_paths`）。
登记方式沿用 `.pi/skills-lock.json` 的纪律：仓库 + 固定提交 + 许可 + 运行时依赖；**不做自动更新**，升级时手动重新克隆并对比。

| 目录 | 仓库 | 固定提交 | 许可 | 用途 | 运行时依赖 |
| --- | --- | --- | --- | --- | --- |
| `cosyvoice/` | https://github.com/FunAudioLLM/CosyVoice | `074ca6dc9e80a2f424f1f74b48bdd7d3fea531cc` | Apache-2.0（见 `cosyvoice/LICENSE`） | CosyVoice3 中文 TTS 推理（`voice.engine=cosyvoice3`） | 与 FunASR fa-zh 共用项目根 `.venv/`，由 `uv sync --locked` 同步。模型位于 `.cache/modelscope/models/FunAudioLLM--Fun-CosyVoice3-0.5B-2512` |

## cosyvoice 说明

- 子模块：`cosyvoice/third_party/Matcha-TTS`（https://github.com/shivammehta25/Matcha-TTS，提交 `dd9105b34bf2be2230f4aa1e4769fb586a3c824e`），
  推理时只用到它的 Python 包（`matcha.models.components.*`），不需要单独安装其训练依赖。
- 在 `G:\mmm` 运行 `uv sync --locked` 安装项目锁定的 Windows 推理依赖。两阶段和读音回归都会调用这个环境。
- 模型快照中的 `cosyvoice3.yaml` 及 `CosyVoice-BlankEN/` 用于初始化。推理加载 `llm.pt`、`flow.pt`、`hift.pt`，参考音前端使用 `campplus.onnx` 和 `speech_tokenizer_v3.onnx`。实现见 `cosyvoice/cosyvoice/cli/cosyvoice.py` 的 `CosyVoice3.__init__`。
- **参考音授权**：当前 `voice.engines.cosyvoice3.settings.reference_audio` 指向 `cosyvoice/asset/zero_shot_prompt.wav`（仓库自带示例音）。
  它是官方示例，不是我们的声音。**发布前必须确认来源与授权**（克隆真人声音需本人授权），否则换成自录音频。
