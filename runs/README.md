# runs/ 工作目录

本目录只存生产中或失败待恢复的过程记录。成功交付会删除本次 run；最终文件在 `output/<日期>/`，每条为 MP4 和 `-titles/` 下两份平台标题 TXT。抖音标题尾部的交付校验信息支持现场删除后的完整性核对与主体去重。

配音、字幕、截图、证据、内部教程、QA 与审核页均为中间文件。Remotion bundle 和安装下载缓存放 `.scratch/<content>/<run>/`，同样自动删除。失败保留现场，恢复命令见 [恢复指南](../.pi/skills/pipeline-skills/skills/tool-video-pipeline/references/recovery.md)。共享 input/scan 在最后使用者结束后回收。

`node src/cli.ts selftest` 成功后删除本次生成的夹具视频与现场；测试源码、模型、字体、浏览器和运行环境保留。自检失败时保留现场供排查。

清理中断后执行 `node src/cli.ts cleanup --delivered <标题目录>`，再执行 `node src/cli.ts delivery-check --delivered <标题目录>`。最终目录只读总复核：`node scripts/maintenance/verify-final-output.ts`。
