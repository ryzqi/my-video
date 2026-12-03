---
name: tool-factcheck
description: 仅显式工具实测介绍流程。核验入选工具的官方功能、价格、范围与门槛，输出带证据、哈希和 claim_id 的 facts.json。
---

> 「普通人生活研究所」账号内容走 `life-video-pipeline`，不使用本技能的工具实测默认规则。

# 核验事实

输入 selection.json、input 登记的官方页面和 capture 证据；仓库另读 repository.json、固定提交的 README 原文及 installation.json，已有译文时一并核对，网站/App 另读 site_check.json。输出符合 schemas/facts.schema.json 的 facts.json。

1. 官方功能、价格和条件回到仓库、定价页及帮助中心核实。安装观察使用本次真实日志，claim.test_record_id 与 input.test_records 绑定 installation.json；引用日志时原样复制到 capture/text/ 并计算哈希。
2. 每条 claim 填 text、claim_type、verification_method、source_url、final_url、evidence_excerpt、snapshot_path、content_hash、retrieved_at、checked_at、status、evidence_level、recheck_after。
3. snapshot_path 指向 capture/text/ 正文；content_hash 对应该文件，摘录可在其中找到。正式 HTML 和 Markdown 副本在 capture/snapshots/、capture/markdown/；发现快照只用于选题依据。
4. 区分 official_statement、editorial_judgment、observed_result，以及 shipped / rolling_out / public_preview / waitlist / announced。厂商效果宣传保留归属。
5. 冲突来源分别保留时间与摘录，核对版本、计费周期及范围；无法消解则标 disputed / unconfirmed。未知字段写“尚未确认”。
6. 按配置安排复查：价格与额度 30 天，功能、界面及范围 90 天。试用、免费额度、月付与年付折算分别陈述。
7. 填事实卡：用途、功能及状态、价格口径、免费限制、平台、界面与处理语言、官方地区/币种、账号条件、数据处理、来源。availability.verdict_on_china_mainland 按实际填 yes/no/unknown；不要求为 yes，unknown 可无 claim，yes/no 在 availability.claim_ids 引用至少一条可信的 verified claim：官方/帮助中心的已核验地区与使用条件，或绑定真实 test_record_id 的 hands_on_test 观察。须核对中国大陆普通网络下获取、部署与核心功能及必要账号、下载、模型/API、依赖的使用路径，保存核验时间、网络条件和实际范围；中文界面、代理成功或首页可打开不能代替。自部署大众应用写清本地/境内依赖路径及资源、费用限制。FC-09 检查结论与 claim 绑定，证据语义仍须人工逐条核对；no/unknown 不因地区条件停止制作，不承诺所有地区或长期可用；明确声称境内可用时仍须 yes 及可信依据。
8. 项目名称≤36 字、核心用途≤108 字，供图卡、正文与标题使用。落点由 QA 从脚本和分镜派生；**凡是已核验但本片不打算用的 claim，写 facts 时就直接填 `unused_reason`**（QA 的 PV-03 会逐条追问），不要等 qa 报错再补。

赚钱增收类核实操作流程、投入、抽成、收款与平台条件；工具功能不能证明用户能获得订单或收入。亲子育儿类核实适用年龄、家长参与、儿童账号与数据处理，效果宣传保留官方归属。健康生活类核实适用人群、设备和数据来源，区分记录、提醒、健康信息与诊断/治疗；涉及效果的说法须有相应证据，不能从功能描述推导。

将 facts 与后续内容放入同一个内容包，交给 topic-selector；默认由 run 统一检查，只有定位问题时单独执行 check。主要功能缺证据、影响推荐的费用或范围无法确认、快照/摘录不符、社区线索冒充官方事实时停止。

网页需要辅助阅读时可用 baoyu-url-to-markdown；claim 仍绑定正式 capture/text/ 证据。
