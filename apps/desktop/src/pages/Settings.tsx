import { useWorkspace, useTask } from '../workspace';
import { Feedback, PageHeading } from '../ui';
export default function Settings() {
  const {
    snapshot,
    act
  } = useWorkspace();
  const {
    settings
  } = snapshot;
  const task = useTask();
  return <><PageHeading title="工作台设置" description="本地路径、工具可用性与自动化边界，以实际检测结果为准。" /><Feedback task={task} /><section className="paper"><h2>资料位置</h2><dl><dt>项目根目录</dt><dd className="path">{settings.rootDir || '未配置'}</dd><dt>工作台数据目录</dt><dd className="path">{settings.dataDir || '未配置'}</dd><dt>更新目标</dt><dd>抖音每日 {settings.dailyDouyin} 条 / 小红书每周 {settings.weeklyXhs} 条</dd></dl><p className="muted">在 config/workbench.local.json 设置 dailyDouyin（日更）和 weeklyXhs（周更），填 0 关闭对应库存提醒。修改后重启工作台。</p></section><section className="paper"><h2>工具安装状态</h2><p className="muted">只核对项目内文件，不代表模型已授权或原生构建可用。</p>{settings.tools.length ? settings.tools.map(tool => <article className="list-row" key={tool.name}><div><strong>{tool.name}</strong><p className="path">{tool.path || '未配置可执行路径'}</p><small>{tool.detail || '无更多检测说明'}</small></div><span className={`tag ${tool.installed ? '' : 'warning'}`}>{tool.installed ? '已安装' : '未安装 / 未检测到'}</span></article>) : <p>服务尚未返回工具检测信息。请检查本地配置后重新载入。</p>}</section><section className="paper"><h2>自动化与账号边界</h2><dl><dt>浏览器自动化</dt><dd>{settings.browserEnabled ? '已启用工具入口；是否登录由执行时探测，不代表已登录。' : '未接通平台配方，不会启动填表或巡检。'}</dd><dt>定时调度</dt><dd>{settings.schedulerEnabled ? '服务报告已启用，请以实际运行记录为准。' : '尚未接通。保存 Cron 或更新目标不会自动执行。'}</dd><dt>发布方式</dt><dd>仅 draft_confirm。不会自动点击发布；验证码和登录异常交给人工处理。</dd></dl></section><section className="paper"><h2>本地 ASR 初始化</h2><p>当前配置：{settings.asrProfile}。按需初始化会交给本地运行时；模型和工具未配置时将报告真实错误，不会切换配音或伪造转写。</p><button className="primary" disabled={task.pending} onClick={() => void task.run(() => act({
        action: 'initialize_asr',
        data: {
          profile: settings.asrProfile
        }
      }), 'ASR 初始化请求已返回，请核对工具检测结果。')}>初始化当前 ASR 配置</button></section></>;
}
