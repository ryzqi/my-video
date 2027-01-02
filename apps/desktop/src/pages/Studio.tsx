import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { concreteFocus } from '../../../../packages/schema/src/guards';
import type { PrepublishState, PracticeFeed, PracticeLead, ProductionProgress, ProductionResult, SourceLink, StudioItem, StudioLibrary } from '../../../../packages/schema/src/index';
import { dispatch, nativeDesktop, openDelivery, openSource, productionProgress, startProduction } from '../api';
import { localDay } from '../cadence';
import { usePlatforms } from '../platform';
import { platformLabel } from '../ui';
import { platforms } from '../../../../packages/schema/src/platform';
import { AgentProgress, useAgent } from '../agent';
import AgentLibrary from '../AgentLibrary';
import './studio.css';

const kinds = { post: '社区原帖', peer: '同行原作', evidence: '需求与旁证', reference: '参考资料', related: '拓展同行' };
const host = (url: string) => new URL(url).hostname.replace(/^www\./, '');
const platform = (url: string) => {
  const domain = host(url);
  return domain === 'douyin.com' ? '抖音' : domain === 'xiaohongshu.com' ? '小红书' : domain;
};
const historyTabs = ['选题', '博主', '已导出'] as const;
type Tab = '线索' | typeof historyTabs[number];
const stamp = (value: string) => new Date(value).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
const outcomes: Record<PracticeFeed['outcome'], string> = {
  complete: '两端检索完成', planning_failed: 'Pi 未生成有效检索词，请检查默认模型或额度',
  review_failed: 'Pi 筛选失败，未加入未审核的摘要', browser_failed: '检索中断，请检查 ego lite 和网络',
  human: '遇到登录或验证，已交还浏览器，请在 ego lite 中查看', interrupted: '上轮采集中断，未标记为完成',
};
function DiscoveryStatus({ feed }: { feed?: PracticeFeed | null }) {
  if (!feed) return null;
  const count = feed.items.filter(row => row.capturedAt >= feed.attemptedAt).length;
  return <div className="discovery-status" role="status" data-warning={feed.outcome !== 'complete'}>
    <strong>{feed.outcome === 'complete' ? '公开推荐' : outcomes[feed.outcome]}</strong>
    <span>{stamp(feed.attemptedAt)} · 本轮收录 {count} 条</span>
  </div>;
}
function WebLink({ url, children }: { url: string; children: ReactNode }) {
  const [failed, setFailed] = useState(false);
  return <><a href={url} title={url} target="_blank" rel="noreferrer noopener" onClick={event => {
    if (!nativeDesktop()) return;
    event.preventDefault();
    void openSource(url).catch(() => setFailed(true));
  }}>{children}<svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 12l8-8M5 4h7v7" /></svg></a>
    {failed && <small role="alert">未能打开，请复制链接：{url}</small>}</>;
}
function Folder({ date, id }: { date: string; id: string }) {
  const [failed, setFailed] = useState(false);
  if (failed || !nativeDesktop()) return <small>{failed && '打开失败，请检查目录：'}output/{date}/{id}/</small>;
  return <button className="text-action" onClick={() => void openDelivery(date, id).catch(() => setFailed(true))}>打开交付目录</button>;
}
function Cover({ date, id }: { date: string; id: string }) {
  const [src, setSrc] = useState('');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      void dispatch({ action: 'studio_cover', data: { date, id } }).then(value => {
        if (typeof value !== 'string' || !/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(value)) throw new Error();
        if (active) setSrc(value);
      }).catch(() => { if (active) setFailed(true); });
    }, 160);
    return () => { active = false; clearTimeout(timer); };
  }, [id, date]);
  return <div className="studio-cover">{failed ? <small>封面不可用</small> : src && <img width="90" height="160" src={src} alt="已导出的抖音封面" decoding="async" onError={() => setFailed(true)} />}</div>;
}
function Sources({ links }: { links: SourceLink[] }) {
  return <ul className="source-links">{links.map(link => <li key={link.url}>
    <small>{kinds[link.kind]} · {platform(link.url)}{link.checkedOn && ' · ' + link.checkedOn + ' 核对' + (link.site ? '站点' : '署名')}</small>
    <WebLink url={link.url}>{link.title}</WebLink>
    {link.author ? <div className="byline">{link.site ? '站点' : '作者'}　{link.profile ? <WebLink url={link.profile}>{link.author}</WebLink> : link.author}</div>
      : (link.kind === 'post' || link.kind === 'peer') && <small>原记录未署名</small>}
  </li>)}</ul>;
}
const draftMessages: Record<PrepublishState, string> = {
  filled: '已核对素材、标题、正文和话题。发布前请确认账号及声明。',
  not_started: '尚未填稿。请先处理另一端的浏览器提示，本期素材已保存在本机。',
  human: '请处理浏览器权限、登录或验证提示。请接管 ego lite，检查上传进度并手动完成剩余步骤。',
  page_changed: '页面或控件无法确认，已停止。请检查 ego lite 中的上传页，再决定是否手动补填。',
  occupied: '检测到已有内容，未覆盖。请在浏览器核对作品和文案。',
  upload_failed: '平台提示上传或处理失败，请在浏览器查看原因。',
  unconfirmed: '请在浏览器检查上传进度、素材预览和文案，勿重复上传。',
  mismatch: '标题、正文或话题与原稿不一致，请对照「发布素材.md」手动修正。',
  unavailable: '未启动上传，请检查工作区的浏览器设置、ego lite 版本和文件。',
  interrupted: '未收到浏览器回执，上传状态未知。请先检查 ego lite，不要重复上传。',
  invalid_delivery: '交付复查未通过，未上传。请检查本期文件和文案是否有改动。',
};
const draftLabels: Record<PrepublishState, string> = {
  filled: '已填好，待发布', not_started: '尚未开始', human: '需要验证', page_changed: '页面待核对',
  occupied: '已有草稿', upload_failed: '上传失败', unconfirmed: '上传待确认', mismatch: '文案待核对',
  unavailable: '浏览器不可用', interrupted: '未收到回执', invalid_delivery: '素材待检查',
};
function Result({ data }: { data: ProductionResult }) {
  const draft = data.douyinDraft;
  const prepared = data.prepublish;
  const ready = prepared && Object.values(prepared).every(state => state === 'filled');
  const date = data.public_files.douyin[0].split(/[\\/]/)[1];
  return <section className="studio-result" aria-label="本期交付">
    <header><strong role="status">{prepared ? ready ? '预发布已就绪，等待你发布' : '预发布回执' : !draft ? '双端核验通过 · 仅本地导出' : draft === 'filled' ? '抖音已填稿 · 待你发布' : '抖音填稿未完成 · 需人工处理'}</strong>
      <div><Folder id={data.id} date={date} /><WebLink url={data.source_url}>本期原帖</WebLink></div>
    </header>
    {prepared && <ul className="prepublish-results">{platforms.map(platform => <li key={platform} data-ready={prepared[platform] === 'filled'}>
      <strong>{platformLabel(platform)} · {draftLabels[prepared[platform]]}</strong>
      <p role={prepared[platform] === 'filled' ? 'status' : 'alert'}>{draftMessages[prepared[platform]]}</p>
    </li>)}</ul>}
    {draft && <p role={draft === 'filled' ? 'status' : 'alert'}>{draftMessages[draft]}</p>}
    {draft && <span>两端文件已保存在本机，小红书未上传。 </span>}
    <details><summary>查看 9 份交付文件</summary>{[...data.public_files.douyin, ...data.public_files.xhs].map(file => <div key={file}>{file}</div>)}</details>
  </section>;
}
const productionSteps = [
  { stage: 'research', label: '选题取证' }, { stage: 'writing', label: '写稿设计' },
  { stage: 'preview', label: '样张检查' }, { stage: 'render', label: '配音成片' },
  { stage: 'verify', label: '双端核验' }, { stage: 'prepublish', label: '浏览器填稿' },
] as const;
function Timer({ progress, progressError }: { progress?: ProductionProgress; progressError: boolean }) {
  const [start] = useState(Date.now);
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [start]);
  const current = productionSteps.findIndex(step => step.stage === progress?.stage);
  return <div className="studio-running" aria-label="制作进度">
    <div><strong role="status">{current >= 0 ? '正在' + productionSteps[current].label : '正在启动 Pi…'}</strong><time>{Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, '0')}</time></div>
    <ol>{productionSteps.map((step, index) => <li key={step.stage} data-state={index === current ? 'active' : index < current ? 'done' : 'pending'} aria-current={index === current ? 'step' : undefined}>{step.label}</li>)}</ol>
    <p>{progressError ? '进度暂时无法读取，制作请求仍在等待结果，请勿重复启动。' : '请保持窗口开启。填稿时由浏览器自动操作，完成后交给你发布。'}</p>
  </div>;
}
interface Props {
  library: StudioLibrary; refresh: () => Promise<void>;
  producing: boolean; setProducing: (value: boolean) => void;
}
function buildAuthors(library: StudioLibrary) {
  const authors = new Map<string, { name: string; profile: string; posts: StudioItem[] }>();
  for (const { author, profile } of library.creators) authors.set(profile, { name: author, profile, posts: [] });
  for (const item of library.items) for (const link of item.links) {
    if (!link.author || !link.profile) continue;
    const author = authors.get(link.profile) ?? { name: link.author, profile: link.profile, posts: [] };
    if (!author.posts.includes(item)) author.posts.push(item);
    authors.set(link.profile, author);
  }
  const priority = (url: string) => ['抖音', '小红书'].includes(platform(url)) ? 0 : 1;
  return [...authors.values()].sort((a, b) => priority(a.profile) - priority(b.profile));
}
export default function Studio({ library, refresh, producing, setProducing }: Props) {
  const agent = useAgent();
  const feed = agent.data?.workspace.inputs.feed;
  const automatic = nativeDesktop() && library.autoDiscovery;
  const sites = usePlatforms();
  const direct = sites.enabled;
  const [sitePreference, setShowSites] = useState<boolean>();
  const showSites = sitePreference ?? (!feed || sites.data?.pending?.action === 'search'
    || sites.data?.search?.items.some(row => row.capturedAt >= feed.attemptedAt) === true);
  const search = showSites && direct ? sites.data?.search : null;
  const [keyword, setKeyword] = useState('');
  const collecting = agent.active || sites.collecting || !!sites.busy || !!sites.data?.pending;
  const withLeads = automatic || direct;
  const tabs: readonly Tab[] = withLeads ? ['线索', ...historyTabs] : historyTabs;
  const leads: (PracticeLead & { author?: string; likes?: string })[] = search ? search.items.map(row => ({ ...row, excerpt: '', query: search.query }))
    : feed?.items ?? [];
  const [direction, setDirection] = useState<StudioItem>();
  const chosen = direction && library.items.find(item => item.id === direction.id && item.title === direction.title);
  const focus = chosen?.title ?? '';
  const [filter, setFilter] = useState('');
  const [tab, setTab] = useState<Tab>(withLeads ? '线索' : '选题');
  const [channel, setChannel] = useState('');
  const [selected, setSelected] = useState('');
  const [limit, setLimit] = useState(16);
  const [result, setResult] = useState<ProductionResult>();
  const [error, setError] = useState('');
  const starting = useRef(false);
  const launchedAt = useRef(0);
  const [progress, setProgress] = useState<ProductionProgress>();
  const [progressError, setProgressError] = useState(false);
  const subject = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const authors = useMemo(() => buildAuthors(library), [library]);
  const urls = useMemo(() => new Set(library.items.flatMap(item => item.links.map(link => link.url))).size, [library]);
  const exported = library.items.filter(item => item.date);
  const { daily } = library;
  const completed = daily.verified.length;
  const goal = Math.max(daily.dailyDouyin, daily.dailyXhs);
  const met = goal > 0 && completed >= goal;
  useEffect(() => {
    if (!producing || !nativeDesktop()) return;
    let active = true;
    let timer: number;
    async function poll() {
      try {
        const next = await productionProgress();
        if (active && next && Date.parse(next.startedAt) >= launchedAt.current) { setProgress(next); setProgressError(false); }
      } catch { if (active) setProgressError(true); }
      if (active) timer = window.setTimeout(() => void poll(), 1500);
    }
    void poll();
    return () => { active = false; clearTimeout(timer); };
  }, [producing]);
  useEffect(() => {
    // 跨日只刷新本地资料，不重跑采集、制作或上传。制作结束时已有一次刷新。
    if (producing) return;
    const next = new Date();
    next.setHours(24, 0, 0, 0);
    const refreshDate = () => { if (daily.date !== localDay()) void refresh(); };
    const timer = window.setTimeout(refreshDate, next.getTime() - Date.now());
    window.addEventListener('focus', refreshDate);
    return () => { clearTimeout(timer); window.removeEventListener('focus', refreshDate); };
  }, [daily.date, producing, refresh]);
  const q = filter.trim().toLowerCase();
  const counts = { 线索: leads.length, 选题: library.items.length, 博主: authors.length, 已导出: exported.length };
  const rows = tab === '线索'
    ? leads.filter(lead => (!channel || platform(lead.url) === channel) && (!q || [lead.title, lead.excerpt, lead.query, lead.url].some(s => s.toLowerCase().includes(q))))
      .map(lead => ({ key: lead.url, title: lead.title, sub: platform(lead.url) + ('author' in lead && lead.author ? ' · ' + lead.author : ''), date: 'likes' in lead ? (lead.likes ? lead.likes + ' 赞' : '') : stamp(lead.capturedAt), lead }))
    : tab === '博主'
    ? authors.filter(a => (!channel || platform(a.profile) === channel)
      && (!q || `${a.name} ${platform(a.profile)} ${a.profile} ${a.posts.map(p => p.title).join(' ')}`.toLowerCase().includes(q)))
      .map(author => ({ key: author.profile, title: author.name, sub: platform(author.profile), date: `${author.posts.length} 题`, author }))
    : (tab === '已导出' ? exported : library.items).filter(item => !q || `${item.title} ${item.subject} ${item.id} ${item.links.map(l => l.author + ' ' + l.title + ' ' + l.url).join(' ')}`.toLowerCase().includes(q))
      .map(item => ({ key: item.id, title: item.title, sub: item.subject || (item.links[0] && host(item.links[0].url)) || '工作台选题', date: item.date || item.observed, item }));
  const visible = rows.slice(0, limit);
  const current = visible.find(row => row.key === selected) ?? visible[0];
  const lead = current && 'lead' in current ? current.lead : null;
  const item = current && 'item' in current ? current.item : null;
  const author = current && 'author' in current ? current.author : null;
  function reset() { setSelected(''); setLimit(16); list.current?.scrollTo(0, 0); }
  function choose(item: StudioItem) {
    setDirection(item); subject.current?.focus();
    subject.current?.scrollIntoView({ block: 'center' });
  }
  const unfinished = agent.data?.workspace.run && ['running', 'needs_human', 'failed'].includes(agent.data.workspace.run.status);
  const canCreate = nativeDesktop() && !unfinished && !producing && !collecting && !library.missing.length && (!direction || !!chosen && concreteFocus(focus));
  async function create() {
    if (!canCreate || starting.current) return;
    starting.current = true;
    launchedAt.current = Date.now();
    setProgress(undefined); setProgressError(false);
    setProducing(true); setError(''); setResult(undefined);
    try {
      setResult(await startProduction(chosen || undefined));
      try { await refresh(); } catch { setError('制作已返回，来源库暂未刷新。请先核对本期交付，再重新载入。'); }
    } catch (e) { setError(e instanceof Error ? e.message : '未取得本期核验结果，请检查本地环境。'); }
    finally { setProducing(false); starting.current = false; }
  }
  const composer = <section className="composer" aria-label="Pi 视频制作">
      <div className="production-launch">
        <div><h2>开始下一期创作</h2><p>自动选题、写稿与制作，备齐抖音和小红书素材。</p></div>
        <button className="primary make-video" disabled={!canCreate} onClick={() => void create()}><svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 10 7-10 7z" /></svg>{producing ? '制作中…' : '制作视频'}</button>
      </div>
      <div className="production-direction"><label>本期方向<input ref={subject} readOnly aria-label="本期选题方向" value={direction ? focus || direction.title : '由 Pi 自动选题'} /></label>
        {direction && <button className="text-action" disabled={producing} onClick={() => setDirection(undefined)}>改为自动选题</button>}
      </div>
      <div className="production-deliverables"><span><i aria-hidden="true">抖</i><span><strong>抖音视频</strong><small>视频与发布文案</small></span></span><span><i aria-hidden="true">红</i><span><strong>小红书图文</strong><small>五张配图与笔记</small></span></span><span className="production-publish">填好后，由你发布</span></div>
      <p className="studio-note">启动后按今日目标自动制作。点击按钮会额外制作一期，模型和检索可能产生费用。</p>
      {met && <p className="studio-note" role="status">今日产出已达标，再次点击会新做一期。</p>}
      {direction && !chosen && <p role="alert">原选题已变更或移除，请重新选择已有方向。</p>}
      {focus && !concreteFocus(focus) && <p role="alert">内容主题不能直接制作，请选择已有的具体任务。</p>}
      {library.missing.length ? <p className="studio-note">缺少{library.missing.join('、')}。请从完整生产工程打开工作台。</p> : !nativeDesktop() && <p className="studio-note">浏览器可整理选题，实际制作须在桌面版确认。</p>}
      {collecting && !producing && <p className="studio-note" role="status">浏览器任务进行中，完成后可开始制作。</p>}
      {producing && <Timer progress={progress} progressError={progressError} />}
      {error && <p className="notice danger" role="alert">{error}</p>}
      {(result || agent.data?.workspace.run?.delivery) && <Result data={(result || agent.data?.workspace.run?.delivery)!} />}
    </section>;
  return <div className="studio">
    <div className="studio-head">
      <h1>创作中心</h1>
      <section className="daily-output" aria-label="今日产出" data-complete={met}>
        <strong>今日产出</strong>
        <span>抖音视频 <b>{completed}</b>{daily.dailyDouyin > 0 && <small> / {daily.dailyDouyin}</small>}</span>
        <span>小红书图文 <b>{completed}</b>{daily.dailyXhs > 0 && <small> / {daily.dailyXhs}</small>}</span>
        {completed === 1 && <Folder date={daily.date} id={daily.verified[0]} />}
      </section>
    </div>
    <AgentProgress />
    {daily.invalid > 0 && <p className="notice danger" role="alert">今天有 {daily.invalid} 套文件未通过双端核验，未计入产出。请先核对交付目录。</p>}
    {composer}
    <AgentLibrary />
    <div className="library-heading"><h2>来源与历史交付</h2><small>{urls} 个链接 · {exported.length} 套交付</small>
    </div>
    {library.skipped > 0 && <p role="alert">有 {library.skipped} 份记录不可读或格式异常，已跳过。</p>}
    <div className="library-panel" data-results={tab === '线索' && !!search}>
      <section className="library-browser" aria-label="历史来源">
        <div className="browse-tools">
          <div className="segmented" role="group" aria-label="浏览方式">{tabs.map(name => <button key={name} aria-pressed={tab === name} onClick={() => { setTab(name); setFilter(''); setChannel(''); reset(); }}>{name} <span>{counts[name]}</span></button>)}</div>
          {(tab === '博主' || tab === '线索') && <div role="group" aria-label="平台筛选" className="studio-channels">
            {['', '抖音', '小红书'].map(name => <button key={name} aria-pressed={name === channel} onClick={() => { setChannel(name); reset(); }}>{name || '全部'}</button>)}
          </div>}
          {tab === '线索' && direct ? <form className="site-search" onSubmit={event => {
            event.preventDefault();
            if (!keyword.trim() || collecting || producing) return;
            setChannel(''); setShowSites(true); reset();
            void sites.execute({ action: 'search', query: keyword.trim() });
          }}>
            <input type="search" aria-label="站内搜索" placeholder="搜抖音和小红书" maxLength={60} value={keyword} onChange={event => setKeyword(event.target.value)} />
            <button className="primary" disabled={!keyword.trim() || collecting || producing}>搜索</button>
          </form> : <label className="studio-search"><svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><circle cx="10" cy="10" r="6"/><path d="m15 15 5 5"/></svg>
            <input type="search" aria-label="搜索来源库" placeholder={tab === '线索' ? '查找检索词、标题或摘要' : '搜索选题、博主或网址'} value={filter} onChange={e => { setFilter(e.target.value); reset(); }} /></label>}
          {tab === '线索' && <div className="lead-status">
            {search ? <small role="status">「{search.query}」· {search.source === 'observed' && '已核对 '}{search.items.length} 条{platforms.filter(p => !search.completed.includes(p)).map(p => ' · ' + platformLabel(p) + '未读到')}</small>
              : <DiscoveryStatus feed={feed} />}
            {sites.data?.search && feed && <button className="text-action" onClick={() => { setShowSites(!showSites); reset(); }}>{showSites ? '看推荐' : '看搜索结果'}</button>}
          </div>}
        </div>
        <div className="library-list" ref={list}>
          {visible.map(row => search && 'lead' in row ? <article className="site-row" key={row.key}>
            <WebLink url={row.lead.url}>{row.title}</WebLink>
            <small>{row.sub}{row.date && ' · ' + row.date} · {stamp(row.lead.capturedAt)} 站内搜索</small>
          </article> : <button key={row.key} onClick={() => setSelected(row.key)} aria-pressed={row.key === current?.key}>
            <strong>{row.title}</strong><small><span>{row.sub}</span><span>{row.date}</span></small>
          </button>)}
          {visible.length < rows.length && <button className="text-action" onClick={() => setLimit(limit + 16)}>再显示 {Math.min(rows.length - limit, 16)} 条</button>}
          {!visible.length && <p role="status">{filter ? '没有匹配项，换个关键词试试。' : tab === '线索' ? sites.busy === 'search' || sites.collecting ? '正在检索…' : '暂无匹配的公开线索。' : '暂无这类记录。'}</p>}
        </div>
      </section>
      {!(tab === '线索' && search) && <section className="library-detail" key={current?.key} aria-label="来源详情">
        {lead ? <article className="practice-detail">
          <small>{platform(lead.url)} · {stamp(lead.capturedAt)} 采集 · {lead.query}</small>
          <h3><WebLink url={lead.url}>{lead.title}</WebLink></h3>
          {lead.excerpt && <p>{lead.excerpt}</p>}
          <p className="studio-note">来自{lead.searchLikes === undefined ? '必应公开索引' : platform(lead.url) + '站内搜索'}，点击标题核对原帖。</p>
        </article> : item ? <>
          <div className="item-heading">
            {item.date && !producing && <Cover date={item.date} id={item.id} />}
            <div><small>{item.date ? `${item.date} · 已导出` : '历史选题'}　{item.links.length} 个链接</small>
              <h3>{item.title}</h3><div className="item-actions"><button disabled={producing} onClick={() => choose(item)}>用这个方向</button>{item.date && <Folder date={item.date} id={item.id} />}</div>
            </div>
          </div>
          {item.links.length ? <Sources links={item.links} /> : <p>这条选题尚未记录来源。</p>}
        </> : author ? <>
          <small>{platform(author.profile)} · {author.posts.length} 条相关选题</small>
          <h3><WebLink url={author.profile}>{author.name}</WebLink></h3>
          <p className="studio-note">拓展同行只供选题比较，不是原稿证据。未标核对日期的主页来自历史记录。</p>
          {author.posts.map(post => <article key={post.id}><h3>{post.title}</h3><button className="text-action" disabled={producing} onClick={() => choose(post)}>用这个方向</button>
            <Sources links={post.links.filter(l => l.profile === author.profile)} /></article>)}
        </> : <p className="studio-note">{tab === '线索' ? '输入关键词，查看两端相关作品。' : library.items.length ? '选中记录，查看原帖和可用资料。' : '这里会显示本项目已有的选题、稿件与交付记录。'}</p>}
      </section>}
    </div>
  </div>;
}
