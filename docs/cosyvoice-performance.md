# CosyVoice3 本机优化记录

2026-12-04 按操作者的深度优化要求完成本地推理调整。模型、参考音、中英文风格指令与生活视频 `speed=1.05` 沿用已确认方案；未安装新依赖，未调整驱动、系统分页文件、全局环境或第三方源码。

## 硬件与运行环境

- CPU：Intel Core i7-12700H，14 核、20 线程。
- 内存：31.69 GiB；本次 Windows 提交上限同为 31.69 GiB，未配置分页文件。
- GPU：RTX 3060 Laptop，6 GB，计算能力 8.6；驱动 616.56。桌面与其他应用会占用部分显存。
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
| 其他复用 | 参考音特征缓存、项目内 Python 字节码缓存；中英文各自批量加载一次 |
| 资源检查 | CUDA 加载前检查 Windows 可提交内存，默认至少 8192 MiB；并保留既有显存检查。实际快照写入 `tts_result.json` |

`config/pipeline.json` 明确保存 `cudnn`、`tensorrt`、`cuda_graph`、`batch_synthesis` 与 `minimum_commit_mib`。生活入口 `scripts/life/tts-cosyvoice.ts` 开启相同加速组合，并单独固定原有语速、提示前缀与中英文指令。`OMP_NUM_THREADS=1`、`MKL_NUM_THREADS=1` 与 `CUDA_MODULE_LOADING=LAZY` 保留。

`tts_result.json` 分别记录 `decoder`、`acoustic`、`synthesis`，可区分配置开关与真正执行的后端。TensorRT 计划缺失、版本/接口不符、输入越界或执行失败时，保留原因并恢复同一模型的 PyTorch 声学运算。恢复后不再算作 TensorRT 成功。流式、语音转换和生成器文本仍走上游入口。

## 四句中英文对照

固定同一组文本、参考音、指令和 `speed=1.05`，每种语言四句，基线与优化各两轮，按基线中文→基线英文→优化中文→优化英文的顺序重复。不清空系统文件缓存，单次进程独立加载模型。基线为生活入口原先关闭 cuDNN、TensorRT、CUDA Graph 的设置；两者均保留已有低内存加载与参考音缓存。

| 测量项，中位数 | 原设置 | 优化后 | 比值 |
| --- | ---: | ---: | ---: |
| 中文模型合成 | 18.178 s | 7.194 s | 2.53 倍 |
| 英文模型合成 | 18.745 s | 8.043 s | 2.33 倍 |
| 中文完整调用 | 33.437 s | 25.557 s | 1.31 倍 |
| 英文完整调用 | 35.315 s | 23.607 s | 1.50 倍 |
| 中文合成 RTF | 0.8502 | 0.3379 | — |
| 英文合成 RTF | 0.7863 | 0.3374 | — |

完整调用包含解释器、导入、模型加载与文件处理，不能把模型合成提速写成完整流程提速。RTF 是合成用时除以生成音频时长；这批优化音频约为 2.96 倍实时速度。中文基线音频共 21.38 秒、优化后 21.29 秒；英文两者均为 23.84 秒。语速参数未改变，实际时长来自真实 WAV。

八次调用全部成功，32 段 PCM WAV 通过格式、完整帧数和非静音检查。优化调用均实际使用 CUDA Graph、TensorRT 和批量缓存，没有声学回退。TensorRT 实际最大激活空间约 140.6–140.9 MiB，总 GPU 峰值最高 5204 MiB（含桌面与其他应用，按 0.5 秒采样）；Windows 可提交内存最低为 1865 MiB。

同一配置两轮输出 SHA-256 一致；另一次不启用 cuDNN/TensorRT 的 Graph 与批量路径对照也与基线 WAV 一致。完整加速组合涉及 cuDNN/TensorRT 浮点实现，未声称它与关闭这些后端时逐字节一致。自动检查覆盖采样/缓存等价、格式和非静音，不判定主观音色或自然程度。

本轮精简凭证见 [2026-12-04 实测记录](benchmarks/cosyvoice-2026-12-04.json) 的 `comparison`：保存八次测量、实际后端、依赖版本、源码与配置指纹及音频哈希清单的摘要。测试前后指纹一致。早期失败未计入以上通过数据；每种语言只有两轮，该结论限于本机、上述样本和当时后台负载。

## 正式生活入口的 40 句验证

释放部分应用占用后，Windows 可提交内存恢复至约 13.8 GiB。通过 `node scripts/life/tts-cosyvoice.ts <jobFile>` 依次运行中文、英文各 40 句（上述四句重复十组，采样状态按正式流程连续推进），使用当前生产配置，模型、参考音、风格与语速检查均通过。

| 测量项 | 中文 40 句 | 英文 40 句 |
| --- | ---: | ---: |
| 生成音频 | 219.24 s | 227.66 s |
| 模型合成用时 | 60.995 s | 65.689 s |
| 完整调用用时 | 81.066 s | 83.901 s |
| 实际 TensorRT 求解 / PyTorch 回退 | 40 / 0 | 40 / 0 |
| Graph token 数 / 缓存溢出 | 5815 / 0 | 5986 / 0 |
| 总 GPU 峰值，含桌面 | 4184 MiB | 4272 MiB |
| PyTorch 峰值预留 | 1970 MiB | 1824 MiB |
| 最低剩余提交额度 | 7120 MiB | 6644 MiB |

80 段 WAV 全部通过格式、完整帧数、非静音与哈希记录检查，没有漏句、设备回退、声学回退或资源探针错误。两个作业均一次加载模型，使用独立声学流与跨句缓存。与四句对照相比，本轮关闭了部分应用，后台负载较低；长批次数据仅说明连续运行结果，不能替代同条件基线的提速比较。

精简凭证见 [2026-12-04 实测记录](benchmarks/cosyvoice-2026-12-04.json) 的 `production_batch`，测试前后推理源码与生产配置指纹一致。按操作者后续清理要求，归档前重新校验了本轮 112 段 WAV（四句对照 32 段、连续批量 80 段）；归档保留测量值、后端计数、源码指纹、原回执哈希与音频哈希清单摘要，测试样音、临时作业、日志和备份随后清除。无社媒发布。

## Windows 资源边界

早期全量矩阵出现访问违例、`CUDA error: unknown error` 与分配失败。当时空闲物理内存仍有约 8.6 GiB，但可提交内存只剩约 0.89 GiB。停止本次测试进程后额度恢复，离线回归也恢复正常。物理内存空闲不等于仍有足够提交额度。

加载前的 8192 MiB 是结合这台机器测得的资源余量，不是模型参数大小。检查只反映启动时状态，其他进程仍可在运行中消耗内存。40 句正式入口验证的第一次尝试在启动阶段被检查拦住：可提交内存 7726 MiB，未加载 CUDA，未生成音频。操作者选择关闭应用，额度恢复后才完成上表验证。该失败现象记于此处，原始临时现场随本次授权清理；没有下调阈值或修改系统分页文件。

## 当前不适用的方法

- 本机 PyTorch 2.3.1 的 Inductor 明确拒绝 Windows：`Windows not yet supported for inductor`，因此不启用 `torch.compile`。
- 当前安装未提供 FlashAttention、Triton、vLLM、bitsandbytes 或 torchao。PyTorch 实际报告未编译 Flash Attention；已有 SDPA 不等于启用了 FlashAttention 内核。
- 不进行未经验证的低位量化、采样精度修改、模型替换、额外并行模型实例或升级整套 CUDA/PyTorch。6 GB 显存及有限提交额度下，并发装载还会减少稳定余量。

## 复测

命令均在项目根执行；输出目录必须是项目 `.scratch` 下尚不存在的新目录。正式适配器仍使用本地固定模型，不下载或发布内容。

```powershell
Set-Location 'G:\mmm'
.\.venv\Scripts\python.exe -X pycache_prefix=G:/mmm/.cache/python scripts/voice/benchmark_cosyvoice.py --profiles baseline batch --repeats 2
npm run typecheck
npm run test:voice
```

验证命令在 `G:\mmm` 执行：`npm run typecheck` 通过，`npm run test:voice` 18 项通过，`npm run test:life` 19 项通过，`npm run test:life:media` 通过，`git diff --check` 通过。Python LSP 批量检查部分超时，未将未确认的结果标为静态检查通过。

基准程序记录依赖版本、源码与配置指纹、实际后端、逐句音频哈希、PyTorch 分配及预留显存、总 GPU 峰值和 Windows 最低提交额度。音频验证使用标准库，避免测量进程额外加载 NumPy/BLAS。离线回归使用小型真实 Qwen2 与上游接口，验证解码、采样、Graph 复用/溢出、批量错误传播、TensorRT 回退及提交内存判断，不替代正式模型实测。
