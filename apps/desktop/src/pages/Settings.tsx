import { useWorkspace, useTask } from '../workspace';
import { usePlatforms } from '../platform';
import { Feedback } from '../ui';
import { AgentProgress, useAgent } from '../agent';

export default function Settings() {
  const { settings, act } = useWorkspace();
  const { enabled } = usePlatforms();
  const task = useTask();
  const agent = useAgent();
  return <div className="settings-page">
    <h1>工作台设置</h1>
    <p className="page-description">日常目标、运行环境与本地工具。</p>
    <AgentProgress />
    <Feedback task={task} />
    <section className="paper"><h2>日常使用</h2>
      <dl>
        <dt>更新目标</dt><dd>抖音每日 {settings.dailyDouyin} 条 / 小红书每日 {settings.dailyXhs} 条</dd>
        <dt>模型</dt><dd><code>{settings.piModel}</code>（{settings.piProvider}）</dd>
        <dt>思考档位</dt><dd><code>{settings.piThinkingLevel}</code></dd>
        <dt>站内搜索与账号数据</dt><dd>{enabled ? '使用当前登录账号，按需读取，结果仅存本机。' : '需在已配置浏览器的桌面工作台使用。'}</dd>
        <dt>日常 Agent</dt><dd>{agent.data?.enabled ? '打开软件自动执行。同日重开复用进度；失败或登录验证后，由顶部继续任务。' : '尚未启用，请核对浏览器和采集配置。'}</dd>
      </dl>
    </section>
    <details className="paper"><summary>自动工作流说明</summary>
      <dl>
        <dt>选题与复盘</dt><dd>自动同步两端作品，逐条分析完播率与互动率，拆解同行结构，再维护有来源的选题库。作品数据与公开材料会交给工作台配置的模型，可能消耗额度。</dd>
        <dt>热点监控</dt><dd>自动读取热榜与技术社区，Agent 筛选相关方向并带入检索、选题和制作。默认每 30 分钟采集，后台分析至少间隔 3 小时；实际时间与来源状态见创作中心。</dd>
        <dt>制作与预发布</dt><dd>今日目标未完成时，每轮最多自动制作一期；开场、标题封面和精修随制作完成。复盘结论与同行方法会进入制作资料。</dd>
        <dt>浏览器填稿</dt><dd>{enabled ? '抖音上传视频，填写标题、简介和话题，跳过封面。小红书上传五张图并填写笔记，最后由你发布。' : '请先配置项目内 ego lite，制作前会检查浏览器条件。'}</dd>
      </dl>
    </details>
    <details className="paper"><summary>资料位置与配置</summary>
      <dl><dt>项目根目录</dt><dd className="path">{settings.rootDir}</dd><dt>工作台数据目录</dt><dd className="path">{settings.dataDir}</dd></dl>
      <p>在 config/workbench.local.json 调整每日目标 dailyDouyin 和 dailyXhs，均填 0 时只整理资料。agentEnabled 控制启动自动执行；practiceAgentEnabled 和 browserEnabled 控制采集与浏览器连接。修改后重启生效。</p>
      <p>登录和验证码由你处理。{settings.schedulerEnabled ? '调度情况以任务记录为准。' : '排期不会触发自动发布。'}</p>
    </details>
    <details className="paper"><summary>工具安装状态</summary>
      <p className="muted">只核对本机文件，模型授权和浏览器连接以实际使用为准。</p>
      {settings.tools.length ? settings.tools.map(tool => <article className="list-row" key={tool.name}>
        <div><strong>{tool.name}</strong><p className="path">{tool.path || '未配置可执行路径'}</p><small>{tool.detail || '无更多检测说明'}</small></div>
        <span className={tool.installed ? 'tag' : 'tag warning'}>{tool.installed ? '已安装' : '未检测到'}</span>
      </article>) : <p>尚未读取工具信息。</p>}
    </details>
    <details className="paper"><summary>本地语音识别</summary>
      <p>当前配置为 {settings.asrProfile}。初始化只影响转写。</p>
      <button className="primary" disabled={task.pending || agent.active} onClick={() => void task.run(() => act({
        action: 'initialize_asr', data: { profile: settings.asrProfile }
      }), 'ASR 初始化请求已返回，请核对工具检测结果。')}>初始化当前 ASR 配置</button>
    </details>
  </div>;
}
