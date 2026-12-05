---
name: tool-video-pipeline
description: 仅显式工具实测介绍流程。以选题、准备与真实核验、run 自动交付三阶段制作工具介绍视频；完整审阅登记渠道，最终仅视频与两平台标题并自动清理。维护工作流时不启动生产。
---

> 「普通人的 AI 实操」账号内容走 `life-video-pipeline`，不使用本技能的工具实测默认规则。

# 三阶段总入口

只在明确要求工具实测时使用。进入各阶段按需读 [工具实测参考路由](references/routing.md)，不把辅助参考作为独立技能调用。

默认只按 **选题 → 准备与真实核验 → run 自动交付** 推进。目录、安装权限和事实规则见[专项生产合同](../../../docs/tool-operation-contract.md)，数据合同见 schemas/，细则见[专项工作流](../../../docs/production-workflow.md)。每次只加载当前阶段所需技能；已有 run 先读取记录与实际哈希，不凭文件存在判定通过。

| 阶段 | 操作 | 结果 |
| --- | --- | --- |
| 1. 选题 | source-radar 并行扫描全部登记来源；topic-screen 完整审阅未跳过候选、解决有效未知项，跨渠道比较后 select；随后 new/capture | 全量候选、来源快照、历史依据、实际覆盖、selection 和正式取证 |
| 2. 准备与核验 | 仓库固定提交并审阅安装计划，check-plan 后按精确哈希 install --register-test-record；网站/App 用 site-check。依据证据准备事实、角度、脚本/审阅、录屏计划与分镜/素材内容包 | 真实核验记录和已编写的内容合同；全文翻译、完整教程按需 |
| 3. 自动交付 | `run --run <run> [--bundle <项目内JSON>] [--replace]` | 一次导入，自动录屏、配音、字幕、时间线、混音、渲染、QA、交付、清理及最终复核；最终 MP4＋两份标题 TXT |

三个阶段是操作组织方式。真实研究、安装审阅、事实和口语复核不能由导入命令代填。安装仍须事先审阅精确命令哈希，run 不自动批准第三方执行。容器在进入自动交付前按已审阅的启动器停止。阶段命令保留作准备、排错和恢复，正常制作无需逐项调用。

## 内容包与可选材料

- 优先将 facts、brief、script、editorial_review、recording_plan、storyboard、assets 放入一个符合 schemas/draft_bundle.schema.json 的包，直接交给 `run --bundle`。分批准备可用 `draft --bundle`，单份修订仍用 `draft --artifact <名称> --file <项目内JSON>`。
- 包内全部合同先过 Schema、主体、凭证和覆盖预检再写入；已有文件须显式 --replace。导入不会代填事实、审阅通过或安装批准。已交付内容冻结，安装通过后仅可修订不改变命令与固定提交的计划说明。
- README 全文翻译和教程不再默认必做。需要译文时 readme-translator 按固定提交全文翻译并 translate；需要教程时 deployment-verifier 按真实步骤、重试错误和限制编写。材料存在就完整校验，缺少可选材料不阻断视频；安装、日志截图、重试历史和页面证据仍必须真实完整。
- 口语润色按问题选择 studio-script、humanizer 或 humanizer-zh，在同一份脚本和 editorial_review 内完成；不用为每个技能增加一轮。脚本复核后 OpenMotion 选主风格，本地美术、分镜与素材共用 visual-direction.md；多场景衔接有需要且许可适用时才使用 onetake。
- onetake 仅限非商用或另有商业许可；用途未明且无商业许可时沿用本地/vidmoat 工艺。没有跨场持久对象或连续性评分，不运行上游独立渲染、配音、审片或评分脚本。

## 研究与核验边界

- 当前三来源为小众软件、Product Hunt、GitHub Trending daily，每渠道最多十条，全量汇总去重并完整审阅，不能首项合格就停止。来源失败如实记账，全部为空停止；覆盖记录不能声称完整渠道均成功。
- 当天未选题扫描可用 scan --reuse 只读复核。跨日、配置/历史变化、缺哈希或已有 selection 则拒绝；复用不更新页面，也不免除完整审阅。已交付主体去重，昨日榜首去重仅覆盖仓库。
- 赚钱增收、亲子育儿、健康生活等大众日常需求均可比较，需要自己部署的大众应用按终端任务判断；开发基础设施仍排除。地区如实记录，require_mainland_china=false 时 no/unknown 不淘汰；其他有效资格条件的未知须解决。不得把代理成功、中文界面或官网 200 写成境内核心可用。
- screen-fetch 只接受当天板内主体，保留正文、时间、URL、摘录、哈希和逐页失败；逐跳遵守 robots，只允许 GET/HEAD，不绕登录、验证码或付费墙。Product Hunt 官网标签仅作线索，失败后查公开搜索和官方资料，不扩大候选。
- capture 正式取证，发现快照不可直接作为 claim 证据。入 run 时按引用打包全部来源快照、全部审阅证据和实际历史依据，复制后重算 selection，不带未引用临时研究文件。所有抓取、下载、克隆和临时写入必须在项目内。
- 网站/App 只真实打开公开官方页面，不假装安装或登录；facts 不写 observed_result。仓库保留固定提交、计划、真实安装/空目录一键/功能复验及日志截图。视频介绍用途、功能与必要条件，不展示内部生产或把官方宣传写成实测。

## 自动媒体与交付

run 按输入、输出、执行器和运行时指纹复用或重建；timeline/mix 不重复构建有效产物，模板变更会自动使渲染失效。最终 MP4 必须实际为 1080×1920、9:16、SAR1:1、无旋转、30fps、H.264 4:2:0 和 AAC48kHz 双声道，并完整解码、实测响度。相同成片、配置、检查器和工具版本才复用 media_check；记录篡改失效，交付/清理仍核对字节哈希。

默认不生成内部封面、教程 PDF、review.html 或待审资料，不配置多模态服务，不要求人工审片/听审，也不连接发布平台。主动排错才用 render --cover、review 或 deliver --preview；教程预览要求先提供教程。画面仅真实截图、录屏、本地 Remotion/HTML/确定性 SVG，不用 AI 图像/视频。

声音使用本地 CosyVoice3/FunASR，字幕沿用批准文本；英文原样朗读，数字/版本按 reading_rules，只有规则无法判断的孤例才询问。真实声波裁剪句尾，不拖静音或降速凑时长。版式、安全区、价格与限制遵守项目配置和当前模板。

## 恢复与完成

缺资料或失败时先定位原因并继续独立工作；真正需要外部信息或授权时给出具体方案，不伪造通过。正式取证失败且尚未安装通过用 capture --run 原run；网络/超时安装按原run --retry，旧日志保留。改提交、重建环境、改已通过安装的脚本或修改已交付内容时新建 run。

内容修订并重新核对依赖后直接 run --run 继续；精确恢复方式见 [恢复与重跑](references/recovery.md)。首次 install 必带 --register-test-record。new --scenario 仅用 input Schema 枚举。

成功后自动交付与清理，并复核三个最终文件。中断用 cleanup --delivered 恢复，再 delivery-check --delivered；不额外留下 checks/ 或 JSON，不探测已删除安装资料的构件地址。共享输入/扫描有其他引用时保留，未知用户文件和历史正式产物不删除。

完成时报告视频/标题路径、清理与实际自动检查结果及限制，不声称人工审片或平台发布。修改技能需同步实际合同、检查和执行能力，纯操作说明不虚构新闸门；现行工作流见 docs/production-workflow.md，来源版本和适用边界以 .pi/skills-lock.json 及各技能本地参考为准。
