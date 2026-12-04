---
name: topic-selector
description: 仅显式工具实测介绍流程。根据多渠道入选主体及已核验事实编写 brief.json，将大众日常任务、受众与上手条件落到讲述角度，并执行现有评分与否决规则。
---

> 「普通人生活研究所」账号内容走 `life-video-pipeline`，不使用本技能的工具实测默认规则。

# 编写 brief

输入 selection.json、facts.json；仓库另读 installation.json，网站/App 读 site_check.json。主体已由 topic-screen 完整比较后选定；本阶段评估事实与素材是否充分，不重新选榜首。读取胜出项的 comparison 与条件，把具体普通人、日常任务和结果落实到 audience / angle；不把框架、API 或开发基础设施改写成“人人能用”。没有对应的事实依据时停止，不凭比较评分补造功能。赚钱增收、亲子育儿、健康生活与办公学习、家庭生活等日常需求均在范围内；写明接单者、家长或健康管理用户的具体任务，避免只写“普通大众”。工具功能、投入和实际结果分开核实，不能将辅助增收写成保收益、将亲子功能写成提分保证、将健康记录写成诊疗效果。

1. 填写评分及 total，分项上限为：scenario_need 30、new_information 20、scope_clarity 20、material_sufficiency 20、brand_fit 10。
2. 填写七项 veto_checks：核心功能有官方支持、无需虚构体验、范围声明可用、AI 标识与素材方案可行、无绝对化措辞、合法素材充足、用途具体。
3. 写 scenario_tag、audience、angle。scenario_tag 与 input 一致，枚举见 schemas/input.schema.json；新增方向分别使用“赚钱增收”“亲子育儿”“健康生活”，其他日常需求按主要任务归类，没有匹配项时用“其他”。
4. 当前生产使用 single_tool。rejected 记录实际落选项及理由；没有则填空数组。
5. 输出符合 schemas/brief.schema.json 的 brief.json，交给 zh-scriptwriter。

checkBrief 的 BR-01～BR-05 检查分数门槛、分项总和、七项否决、落选理由和场景一致性。门槛取 config/pipeline.json 的 checks.min_topic_score，当前为 60；评分不足或否决项未通过时停止并保留原因。

需要评估受众与角度时可参考 content-strategy；有真实平台导出数据时使用 metrics-review。
