import { useState } from 'react';
import RadarDigest, { runLabel } from './RadarDigest';
import type { SeedInput, Creator } from '../../../../packages/schema/src/index';
import { Empty, Feedback, Field, PageHeading, platformLabel } from '../ui';
import { useTask, useWorkspace } from '../workspace';
const blank: SeedInput = {
  name: '',
  keywords: [],
  excludeKeywords: [],
  dyMinLikes: 5000,
  xhsMinInteract: 1000,
  dyMinRatio: 0.3,
  xhsMinRatio: 0.5,
  dyCreatorMinFans: 100000,
  xhsCreatorMinFans: 30000,
  maxAgeDays: 7,
  topN: 5,
  cronExpr: '0 9 * * *',
  enabled: true
};
const numericFields: [keyof Pick<SeedInput, 'dyMinLikes' | 'xhsMinInteract' | 'dyMinRatio' | 'xhsMinRatio' | 'dyCreatorMinFans' | 'xhsCreatorMinFans' | 'maxAgeDays' | 'topN'>, string][] = [['dyMinLikes', '抖音最低点赞'], ['xhsMinInteract', '小红书最低赞藏'], ['dyMinRatio', '抖音最低赞粉比'], ['xhsMinRatio', '小红书最低赞粉比'], ['dyCreatorMinFans', '抖音标杆最低粉丝'], ['xhsCreatorMinFans', '小红书标杆最低粉丝'], ['maxAgeDays', '最近天数'], ['topN', '每轮精选数量']];
function EvidenceImport() {
  const { snapshot, act } = useWorkspace();
  const task = useTask();
  const [seedId, setSeedId] = useState('');
  const [json, setJson] = useState('');
  return <section className="paper"><h2>导入已有公开证据</h2><p>巡检工具未配置时，可导入已获授权的公开证据元数据，不需要登录账号。不会下载远端视频。每个平台独立精选，仅入选作品新增封面和前 20 条评论；其他作品保留可搜索的元数据。</p><Feedback task={task}/><form onSubmit={e => {
    e.preventDefault();
    void task.run(async () => {
      const candidates: unknown = JSON.parse(json);
      if (!Array.isArray(candidates)) throw new Error('JSON 顶层必须为 RadarCandidate[] 数组，请核对已有证据导出文件。');
      await act({ action: 'ingest_radar', data: { seedId, candidates } });
    }, '证据已通过服务端校验并入库，请核对下方真实记录。');
  }}><fieldset disabled={task.pending}><Field label="归属已保存赛道"><select required value={seedId} onChange={e => setSeedId(e.target.value)}><option value="">请选择已保存赛道</option>{snapshot.seeds.map(seed => <option key={seed.id} value={seed.id}>{seed.name}</option>)}</select></Field><Field label="公开证据 JSON（RadarCandidate[]）" hint="仅接收现有真实记录。客户端只检查数组格式，平台、原作链接、指标和创作者字段由服务端逐项验证。"><textarea required rows={7} value={json} onChange={e => setJson(e.target.value)}/></Field><details><summary>所需字段</summary><p className="path">每项：platform、platformItemId、url、title、publishedAt、likes、collects、comments、shares、creator。creator：platformUid、nickname、profileUrl、followers、totalLikes、recentInteractions、recentViralCount、activeWithin30Days。可选 coverLocalPath、hotComments。</p><p className="muted">本地封面必须为项目根目录内已有的授权文件。不要填写未核实指标或用虚构记录填充。</p></details><button className="primary" disabled={!snapshot.seeds.length}>校验并导入公开证据</button>{!snapshot.seeds.length && <p className="muted">请先保存赛道种子，再选择归属赛道导入。</p>}</fieldset></form></section>;
}
const tierName: Record<Creator['tier'], string> = { S_top: 'S 级标杆', A_rising: 'A 级黑马', B_observe: 'B 级观察', blocked: '已拉黑' };
export default function Radar() {
  const {
    snapshot,
    act,
    navigate
  } = useWorkspace();
  const task = useTask();
  const [tier, setTier] = useState('');
  const creators = snapshot.creators.filter(c => !tier || c.tier === tier).sort((a, b) => b.followers - a.followers);
  const [seed, setSeed] = useState<SeedInput>(blank);
  const [keywords, setKeywords] = useState('');
  const [excluded, setExcluded] = useState('');
  return <><PageHeading title="发现雷达" description="先定赛道，再收证据。真实入库的作品，才进入创作流程。" /><Feedback task={task} />
    {(snapshot.cases.length > 0 || snapshot.crawlRuns.length > 0) && <RadarDigest />}
    <div className="radar-layout"><section className="paper"><h2>赛道种子</h2><Field label="编辑已有配置"><select value={seed.id ?? ''} onChange={e => {
            const found = snapshot.seeds.find(s => s.id === e.target.value);
            setSeed(found ?? blank);
            setKeywords(found?.keywords.join('，') ?? '');
            setExcluded(found?.excludeKeywords.join('，') ?? '');
          }}><option value="">新建赛道</option>{snapshot.seeds.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field><form onSubmit={e => {
          e.preventDefault();
          void task.run(() => act({
            action: 'save_seed',
            data: {
              ...seed,
              keywords: keywords.split(/[,，\n]/).map(s => s.trim()).filter(Boolean),
              excludeKeywords: excluded.split(/[,，\n]/).map(s => s.trim()).filter(Boolean)
            }
          }));
        }}><fieldset disabled={task.pending}><Field label="赛道名称"><input required value={seed.name} onChange={e => setSeed({
                ...seed,
                name: e.target.value
              })} /></Field><Field label="核心关键词" hint="逗号或换行分隔，建议 3–8 个关键词"><textarea required rows={3} value={keywords} onChange={e => setKeywords(e.target.value)} /></Field><Field label="排除关键词"><input value={excluded} onChange={e => setExcluded(e.target.value)} /></Field><details><summary>阈值与调度</summary><div className="form-grid">{numericFields.map(([key, label]) => <Field key={key} label={label}><input type="number" required min={key === 'topN' || key === 'maxAgeDays' ? 1 : 0} step={key.includes('Ratio') ? 0.01 : 1} value={seed[key]} onChange={e => setSeed({
                    ...seed,
                    [key]: e.target.valueAsNumber
                  })} /></Field>)}</div><Field label="巡检 Cron 表达式" hint="仅保存配置；是否调度以设置中的实际状态为准。"><input required value={seed.cronExpr} onChange={e => setSeed({
                  ...seed,
                  cronExpr: e.target.value
                })} /></Field><label className="check"><input type="checkbox" checked={seed.enabled} onChange={e => setSeed({
                  ...seed,
                  enabled: e.target.checked
                })} />启用此赛道</label></details><button className="primary" type="submit">保存赛道</button></fieldset></form></section><section><div className="paper"><h2>开始一轮巡检</h2><p>使用独立观测账号。未配置工具或未登录时，任务会明确停止，不会生成替代记录。</p>{snapshot.seeds.length ? snapshot.seeds.map(s => <div className="list-row" key={s.id}><div><strong>{s.name}</strong><small>{s.keywords.join(' / ')}</small></div><button disabled={task.pending || !s.enabled} onClick={() => void task.run(() => act({
              action: 'run_radar',
              data: {
                seedId: s.id
              }
            }), '巡检请求已返回，请核对下方实际运行记录。')}>立即巡检</button></div>) : <Empty title="还没有赛道种子">在左侧填写关键词并保存，再启动巡检。</Empty>}</div><EvidenceImport/>{!snapshot.cases.length && <Empty title="证据栏还是空的">导入已有公开证据，或先在选题库填写自己的来源。<button onClick={() => navigate('topics')}>新建选题</button></Empty>}</section></div>
    <section className="paper"><h2>创作者跟踪与黑名单</h2>
      <Field label="作者分级"><select value={tier} onChange={e => setTier(e.target.value)}><option value="">全部作者 · 按粉丝数排序</option>{Object.entries(tierName).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></Field>
      {tier && creators.length === 0 && <p className="muted">本级暂无作者。</p>}
      {!snapshot.creators.length ? <p className="muted">巡检发现的创作者会在这里显示；不会预填虚构博主。</p> : creators.map(c => <div className="list-row long-item" key={c.id}><div><strong>{c.nickname}</strong><small>{platformLabel(c.platform)} · 粉丝 {c.followers.toLocaleString()} · {tierName[c.tier]} · 互动中位数 {c.medianInteract.toLocaleString()} · {c.autoTrack ? '已设跟踪' : '未跟踪'}</small></div><div className="actions"><button disabled={task.pending || c.tier === 'blocked'} onClick={() => void task.run(() => act({
            action: 'update_creator',
            data: {
              id: c.id,
              tier: c.tier,
              autoTrack: !c.autoTrack
            }
          }))}>{c.autoTrack ? '暂停跟踪' : '固定跟踪'}</button><button disabled={task.pending} onClick={() => void task.run(() => act({
            action: 'update_creator',
            data: {
              id: c.id,
              tier: c.tier === 'blocked' ? 'B_observe' : 'blocked',
              autoTrack: false
            }
          }))}>{c.tier === 'blocked' ? '移出黑名单' : '加入黑名单'}</button></div></div>)}</section><details className="paper"><summary>巡检与导入记录</summary>{snapshot.crawlRuns.length ? snapshot.crawlRuns.slice().reverse().map(r => <div className="list-row long-item" key={r.id}><div><strong>{runLabel(r)} · {r.status === 'completed' ? '已完成' : r.status}</strong><small>候选 {r.candidatesFound} · 精选 {r.topSelected} · 已有转写 {r.asrProcessed}</small><p className={r.errorLog ? 'risk' : ''}>{r.errorLog}</p></div></div>) : <p>尚未运行巡检。</p>}</details></>;
}
