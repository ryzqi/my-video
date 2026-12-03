---
name: zh-scriptwriter
description: 仅显式工具实测介绍流程。根据 brief.json 和 facts.json 编写原创中文介绍脚本及两平台标题；按 claim 类型措辞，保留价格口径、范围及 AI 声明。
---

> 「普通人生活研究所」账号内容走 `life-video-pipeline`，不使用本技能的工具实测默认规则。

# 编写脚本

输入 brief.json 和已核验 facts.json，先读 config/voice.md 与 config/production.json，再按 studio-script 的用途/受众方法组织；经 humanizer、humanizer-zh 编辑后回查全部事实，输出 script.json 和真实 editorial_review.json。合同与技能映射见 docs/production-workflow.md。最多三个核心功能，标点分句不超过 18 字，价格最多一句结论；不同页面数字逐项记入 pricing_comparison，不能猜测冲突原因。

1. 按“具体任务 → 工具定位 → 2～3 个功能 → 费用与门槛 → 适用判断”组织口播。
2. 每句标明来源：origin=claim 时引用 verified claim_ids；origin=editorial 时不带 claim_ids。
3. official_statement 保留官方归属，editorial_judgment 写为适用性判断。视频介绍项目用途、功能和必要条件；安装过程、实测观察及回归测试放在教程。
4. billing_basis=annual_equivalent_monthly 时写明按年/折算；trial 与免费额度分别陈述，并写清实际限制。
5. 使用固定范围声明：“可用地区、账号、部署和费用以官方说明及本次核验为准。”正文提到境内可用时须引用 facts.availability.claim_ids 中的 verified claim；标题或简介提到时也须在 claims_referenced 中保留对应依据。说明必要账号、部署、模型/API 及费用，不把局部核验说成所有网络永久可用。ai_disclosure 填 used_ai_generation=true、如实声明 AI 配音、platform_identifier_required=true。
6. 直接说明用途与条件，合并重复免责声明。绝对化用语、问候和标题词表以 config/pipeline.json 的 checks 为准。

赚钱增收、亲子育儿、健康生活选题围绕具体任务讲述，例如接单收支、亲子阅读、睡眠记录。增收写清投入和使用条件，亲子写清年龄和家长参与，健康区分记录/提醒与诊疗；不把工具功能改写成收益、提分或疗效保证。相关条件按已核验事实表述，避免增加无关免责声明。

## 开头与标题

首句就是钩子，实际时长不超过 3 秒（timeline 硬门禁）：先给结果、冲突或具体任务，再解释是什么。可用“结果先行”（先看它能省掉哪一步）、“具体任务”（如果你要把 X 变成 Y）、“反常识”（不是换工具，是换流程）、“痛点一句”（这件事最烦的是…）四类结构；不要用产品名+公司介绍+“今天给大家分享”铺垫。首句仍要命中 hook_scene_terms，不以问候、自我介绍或空泛夸张开场（SC-11 / SC-13 / SC-14）。例如：“如果你要把长文档整理成汇报，先看它的导出条件。”

整条按“钩子 → 定位/痛点 → 2–3 个功能（每个配证据）→ 费用与门槛 → 适合谁 → 来源/CTA”推进；结尾用一句可执行的动作收束，不加“点赞关注”式空话。抖音、小红书各写 3 条标题，每个平台至少 2 条包含任务/品类关键词与数字或利益点。标题只承诺正文覆盖的内容，避开 title_pure_emotion_denylist。SC-15 未满足时给 warning。

标题的「任务关键词」只认 `config/pipeline.json` 里 `checks.title_topic_terms` 列出的词，或工具名本身；词表已覆盖赚钱增收、接单、亲子育儿、运动、饮食和睡眠等日常需求。「地图」「历史」这类近义词不算（实测首版 6 条标题因为这个 0/3 过关，加上工具名或换成「学习 / 阅读 / 资料」后 3/3）。数字或价值点同样只认阿拉伯数字与 `title_value_terms` 里的词，「免费开源 / 避坑 / 怎么」都算。

## 节奏与编辑

- 每 5～8 秒安排一个信息点，单场景尽量在 8 秒内，过长则拆场景。
- 根据当前引擎实测语速估算字数；当前检查区间为 4.0～7.5 字/秒，以配置为准。成片偏短时补充有用信息。
- 一句里别单独塞英文缩写（逐字母朗读耗时长但不计字数），也别把一句拆成多个逗号短句：这两类可能把该场景的字/秒压到 4.0 以下（实测两例都跌破下限），而改口播要重跑配音与渲染。需要保留的专有名词放到屏显（`display`）里，口播用中文说法。
- 标题、首屏、口播和结尾围绕同一个问题。费用、限制、来源留给分镜实际覆盖；脚本只使用契约字段。
- 必须按 humanizer 与 humanizer-zh 做口语编辑，保留 claim_id、claim_type、费用限定和确定程度；editorial_review 绑定最终脚本、事实、人设哈希，不能将自动模板填充当审阅。

## 校验与交接

运行 `node src/cli.ts check --run "<目录>"`，处理脚本断言后交给 storyboard-planner 和 asset-planner。变更已渲染脚本时重新配音、对齐、渲染并校验。

事实引用、价格、范围和绝对化用语等阻断规则在 `src/stages/checks.ts` 的 checkScript 中执行；标题、语义与最终听感仍须人工核对。
