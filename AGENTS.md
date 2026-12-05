# AGENTS.md · 普通人的 AI 实操与专项工具实测

默认账号内容只调用一次 `life-video-pipeline`，由主技能自行读取参考、写稿、制作并核验，不需要操作者调用子技能。只从近 14 天 X、Reddit 和技术论坛公开原帖找题，不读个人经历，也不写成第一人称亲历；无合格社区复现才拆公开同行和热点；只分享能帮普通人做完一件事的经验证 AI 工具、Skill 或开源项目。实操内容放在 `output/YYYY-MM-DD/<id>/`（本机日期）：抖音交付中文 MP4 和发布文案，小红书交付五张独立 3:4 JPG 和笔记，不再共用视频。内部字幕、证据与回执留档。执行细节见 [AI 实操工作流](docs/life-workflow.md)。内部走 `select → check → run → verify`，两端共享事实账本但各写稿件。健康、金融、儿童心理等敏感内容进入人工复核；不默认登录、上传或发帖，不绕过验证码，不把合成示意当真实经历，不覆盖旧交付。

默认 AI 实操稿围绕一个任务直给步骤、条件与限制；不写原帖作者经历、核验叙事或自己的亲历。原帖和回执只作内部依据；只制作 `shortlist`，`review_queue` 不出片。用 `life layout` 看两端实际断行；保留动效，不启动连续运动或节奏审片。

2026-12-04 操作者已确认当前生活视频配音方案。正式制作固定使用 `config/life.cosyvoice.example.json`：本地 CosyVoice3 `FunAudioLLM/Fun-CosyVoice3-0.5B-2512`、仓库 `zero_shot_prompt.wav` 参考音、`speed=1.05`、自然轻快的聊天指令，每期只运行一个中文批量合成任务，字幕和画面按实际语音重新计时。完整参数与提示词见 [已确认的配音基线](docs/life-workflow.md#已确认的配音基线)。未经操作者后续明确要求，不更换引擎、模型、参考音、语速、风格或推理设置，不因其他本机配置或合成失败自动切回 Windows System.Speech，不对成片整体加速。语速和时长以实际生成的音频测量为准，不硬凑所有视频的时长。

本机 CosyVoice3 加速基线同于 2026-12-04 确认并固化：FP16 参数与低内存加载、参考音缓存、cuDNN、TensorRT 按实际句长分配、CUDA Graph（KV 容量 1024）、非流式跨句缓存及独立声学 CUDA 流。`config/pipeline.json` 与生活入口保持这套组合；`OMP_NUM_THREADS=1`、`MKL_NUM_THREADS=1`、`CUDA_MODULE_LOADING=LAZY`。CUDA 加载前 Windows 可提交内存至少 8192 MiB，并保留显存检查；资源不足直接报明原因，不自动降低阈值、关闭检查、改系统分页文件或结束其他应用。TensorRT 不可用时可恢复同一模型的 PyTorch 声学路径，须在回执记录实际后端、回退原因与计数，不冒充加速成功。机制、测量范围和复测入口见 [CosyVoice3 本机优化记录](docs/cosyvoice-performance.md)。

修改推理路径须运行 `npm run test:voice` 并以相同文本、声音参数进行前后对照；修改正式批量入口时验证中文 40 句，按真实后端、句数、音频完整性和资源峰值判断结果，不用离线夹具替代正式模型实测。测试样音、日志、临时作业和备份留在 `.scratch`，经明确清理授权后保留精简测量记录再删除本次产物；不得扩大到正式交付物、模型、字体、TensorRT 引擎或归属不明文件。

只有明确要求专项工具实测／真实安装才启用 `tool-video-pipeline`，按其[专项生产合同](docs/tool-operation-contract.md)操作；不要把它的选题、录屏、标题和清理要求加载到默认流程。
