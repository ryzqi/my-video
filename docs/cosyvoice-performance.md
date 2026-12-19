# CosyVoice3 本机配置与复测

生活视频使用已确认的模型、参考音和中文风格指令，语速固定为 1.05。

## 硬件与运行环境

- CPU：Intel Core i7-12700H，14 核、20 线程。
- 内存：31.69 GiB；本次 Windows 提交上限同为 31.69 GiB，未配置分页文件。
- GPU：RTX 3060 Laptop，6 GB，计算能力 8.6；2026-12-20 实测驱动 617.14。桌面与其他应用会占用部分显存。
- Python 3.12.14、PyTorch 2.3.1+cu121、CUDA 12.1、cuDNN 8.9.7、Transformers 4.51.3、TensorRT 10.13.3.9。
- 固定模型：`FunAudioLLM/Fun-CosyVoice3-0.5B-2512`，参考音为 `third_party/cosyvoice/asset/zero_shot_prompt.wav`。

## 实际启用的路径

| 部位 | 实现与边界 |
| --- | --- |
| 权重加载 | 沿用 mmap、严格 `assign=True`、大型层 meta 骨架、直接 FP16 搬卡和共享词表，避免重复加载基座与半精度中间副本 |
| 文本解码 | 沿用 Qwen 主干前向、无 padding 掩码优化与保持采样顺序的实现；开启单 token CUDA Graph，静态 KV 容量 1024，跨句复用，溢出后保留上下文继续普通解码 |
| 声学模型 | 开启既有本机 TensorRT FP16 计划；执行上下文改为 `USER_MANAGED`，按实际句长申请激活内存，不再按最大 3000 帧预留 |
| CUDA 流 | TensorRT 包装成 PyTorch 模块，直接在调用流执行；批量模式使用独立声学流，避免上游每次 ODE 求解的跨流 CPU 同步和 TensorRT 默认流的额外同步 |
| 连续合成 | 原始 `llm_job` 顺序执行，沿用原始 `token2wav`；跨句保留 CUDA 分配，不再每句 `empty_cache()`；解码异常直接传播，失败和提前关闭迭代器均清理会话 |
| 卷积 | 开启 cuDNN，保留默认算法选择，不额外启用高内存自动调优 |
| 其他复用 | 参考音特征缓存、项目内 Python 字节码缓存；一次中文批量加载 |
| 资源记录与显存检查 | 按操作者 2026-12-11 要求取消 Windows 可提交内存门槛，不再按固定额度拦截；加载前内存快照仅写入 `tts_result.json`，采样失败不阻止加载。保留既有独立显存检查 |

`config/pipeline.json` 明确保存 `cudnn`、`tensorrt`、`cuda_graph` 与 `batch_synthesis`，已移除 `minimum_commit_mib`。生活入口 `scripts/life/tts-cosyvoice.ts` 开启相同加速组合，并单独固定原有语速、提示前缀与中文指令。`OMP_NUM_THREADS=1`、`MKL_NUM_THREADS=1` 与 `CUDA_MODULE_LOADING=LAZY` 保留。

`tts_result.json` 分别记录 `decoder`、`acoustic`、`synthesis`，可区分配置开关与真正执行的后端。TensorRT 计划缺失、版本/接口不符、输入越界或执行失败时，保留原因并恢复同一模型的 PyTorch 声学运算。恢复后不再算作 TensorRT 成功。流式、语音转换和生成器文本仍走上游入口。

## Windows 资源边界

Windows 可提交内存只作记录，没有固定门槛。保留独立显存检查，实际加载、分配和 CUDA 错误照常上报。进入加载阶段不代表合成成功，须核对音频与后端回执。

## 当前不适用的方法

- 本机 PyTorch 2.3.1 的 Inductor 明确拒绝 Windows：`Windows not yet supported for inductor`，因此不启用 `torch.compile`。
- 当前安装未提供 FlashAttention、Triton、vLLM、bitsandbytes 或 torchao。PyTorch 实际报告未编译 Flash Attention；已有 SDPA 不等于启用了 FlashAttention 内核。
- 不进行未经验证的低位量化、采样精度修改、模型替换、额外并行模型实例或升级整套 CUDA/PyTorch。6 GB 显存及有限提交额度下，并发装载还会减少稳定余量。

## 2026-12-20 正式中文批量实测

同一台机器、同一套引擎参数、中文 40 句原序输入。运行 `--life-40` 会调用 `scripts/life/tts-cosyvoice.ts`。每轮启动独立进程，每个批次只加载一次模型。两组都在磁盘缓存已预热后连测两轮。首次冷启动、单项试验和补充复测分别存档，均未混入下表。见[逐轮精简记录](benchmarks/cosyvoice-2026-12-20.json)中的 `before-warm` 与 `defer`。

| 指标 | 优化前两轮 | 优化后两轮 |
| --- | --- | --- |
| 整批进程用时（秒） | 52.608 / 53.782 | 48.918 / 51.477 |
| 模型加载（秒） | 6.52 / 6.88 | 5.57 / 5.75 |
| 逐句合成用时之和（秒） | 36.865 / 37.178 | 35.274 / 35.690 |
| 合成用时 ÷ 语音时长 | 0.3101 / 0.3127 | 0.2967 / 0.3002 |
| PyTorch 合成期峰值，已分配 / 已预留（MiB） | 1317.4 / 1826 | 1319.7 / 1764 |
| 整卡显存采样峰值（MiB） | 3958 / 3958 | 3894 / 3988 |

每轮音频共 118.88 秒，40 份单声道 24 kHz PCM WAV 逐句哈希相同。每轮 TensorRT 求解 40 次，PyTorch 回退 0 次，CUDA Graph 解码 3159 个 token，未溢出。两轮均值按进程计缩短 5.6%，按合成计缩短 4.2%。整卡峰值包含桌面及其他进程，未观察到稳定下降。这组数据只反映本机与这组语句。

- 在 Qwen2 的单位置 CUDA Graph 内，14 个查询头按 2 个键值头分组，复用位置掩码，省掉逐次扩展 KV 的副本。多位置首步和超出 1024 容量后的普通解码沿用原路径。用 `decoder.grouped_kv` 核对实际启用情况。
- 开启 TensorRT 时，仍严格加载声学估计器的映射权重，暂留在 CPU 上。只有计划不可用或求解失败时才转为 FP16 搬卡。缺计划、加载失败、越界和执行失败都记录原因和真实求解次数。未改模型、采样、音色、语速、指令、显存门槛或系统设置。

## 复测

命令均在项目根执行；输出目录必须是项目 `.scratch` 下尚不存在的新目录。正式适配器仍使用本地固定模型，不下载或发布内容。

```powershell
Set-Location 'G:\mmm'
.\.venv\Scripts\python.exe -X pycache_prefix=G:/mmm/.cache/python -X utf8 scripts/voice/benchmark_cosyvoice.py --life-40 --repeats 2
npm run typecheck
npm run test:voice
```

如需单独比较加速开关，用 `--profiles baseline batch` 替换 `--life-40`。该模式只有四句，不能用作正式 40 句验证。基准程序记录依赖版本、源码与配置指纹、实际后端、逐句音频哈希、PyTorch 分配及预留显存、总 GPU 峰值和 Windows 最低提交额度。音频验证使用标准库，避免测量进程额外加载 NumPy/BLAS。离线回归使用小型真实 Qwen2 与上游接口，验证解码、采样、Graph 复用/溢出、批量错误传播、TensorRT 回退，以及低提交额度或内存采样失败时仍继续 CUDA 初始化，不替代正式模型实测。
