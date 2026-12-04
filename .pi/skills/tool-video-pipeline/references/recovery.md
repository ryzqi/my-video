# 恢复、变更与收尾

从 G:\mmm 项目根执行。先用 runs --content 找到现场，读取真实日志和当前合同。默认修复后只执行 `run --run <run>`；需要导入修订时使用 `run --run <run> --bundle <项目内JSON> --replace`。单阶段命令仅用于定位、采集准备或精确恢复，不要求重新手工串完整条链。

最终 -titles 目录或 final_delivery.json 出现即冻结交付。交付 rename 后中断可以复核继续，不覆盖最终文件；需要改内容则新建 run。

| 状态 | 恢复方式 |
| --- | --- |
| 当天未选题扫描需按当前政策继续 | scan --reuse <scan_id> 只读复核；跨日、配置/历史变化、缺绑定哈希则重扫；已有 selection 不覆盖 |
| 正式取证失败且安装未 passed | capture --run <原run>，保留失败历史，重核依赖证据；网站/App 继续 site-check |
| repository 网络中断，提交与 README 路径不变 | 同 run repository --retry，使用原 commit/readme |
| 安装 blocked，网络/超时解除 | 同 run install --retry --approved-plan <哈希> --register-test-record；按 step_hashes 和实际证据哈希复用成功步骤 |
| blocked 安装需改脚本 | 重新审阅、check-plan 和批准；冷启动路径需排错才 smoke，需重建环境则新 run |
| 安装 passed 后改脚本/提交或漏登记 | 新 run，不手写 test_records |
| 缺设备、账号或授权 | 完成独立核查并记录缺口；documented 仅按既有授权，不把未知写成通过 |
| 最终文件已产生而清理未完成 | cleanup --delivered <标题目录>，再 delivery-check --delivered；允许幂等重试 |

内容包使用 draft_bundle Schema，全部合同预检成功才开始写入。分批准备可用 draft --bundle，单份修改仍用 draft --artifact / --file。已有稿件显式 --replace，事实、审阅、凭证和安装冻结规则不变。译文、教程、封面不再默认必需，提供后仍完整校验；不删除无关已有材料来规避失败。

run 根据输入、输出、执行器实现、锁文件和 Node 版本判断复用，配音/对齐还绑定 Python 适配器。没有新指纹的旧记录重建一次。模板与真实素材改变会使渲染失效；timeline/mix 有效时不重复构建。成片解码/响度复用还要求视频、配置、检查器及 FFmpeg/FFprobe 版本相同，媒体检查记录本身篡改也失效。所有内容和媒体绑定仍每次核对。

| 改动 | 继续前必须完成 |
| --- | --- |
| 口播、读音覆盖、音色或配音配置 | 复核 script / editorial_review，run 自动重建受影响的配音、字幕和视频 |
| 配音映射、顺序、最小时长 | 核对合同与实际音频，run 重建字幕及其后产物 |
| 录屏计划或交互 | 审阅新计划，按需 record 查看实际结果，核对 storyboard/assets 后 run |
| 画面文字、模板、素材 | 更新合同及素材引用，run 自动使过期时间线/渲染失效 |
| 事实、价格或来源 | 复核 brief/script/editorial_review/storyboard/assets 及受影响的证据，再 run |
| 仅标题 | 修订 script 并重新绑定 editorial_review，再 run；相关阶段按完整合同哈希决定是否重建 |
| 仅可选教程或计划说明 | 核对真实步骤和范围后 run；命令/启动器及提交不变时无需重装 |

不只重跑 QA 来修复过期配音、时间线或画面。自动核对实际比例、SAR、旋转、帧率、编码、完整解码、响度与哈希，通过后直接交付；不增加审片、多模态服务或成片抽帧。内部封面仅 render --cover 按需生成，教程预览要求先有真实教程。

容器类在 run 自动交付前停止，数据卷按实际授权处理；返工 run 先核对 prune-superseded --dry-run。清理先校验三个最终文件和整份路径清单，run 最后删除，失败返回非零。清理信息随抖音 TXT 保留，不额外留下 checks/ 或 JSON；不要再用已删除的 --run 路径复核。共享输入/扫描有其他引用时保留，临时文件统一在 .scratch/<content>/<run>/，未知历史文件不扩大清理。
