import { checkFields, choice, contentKey, line, rows, uniqueKey } from './records.ts';
import { contentId, platform, type LifeMetricHistory } from './metrics.ts';
import { relationships } from './publication.ts';

/** One exclusive attribution per internal settlement ID. Platform snapshots never enter these totals. */
export function commercialReport(input: unknown, history:Map<string,LifeMetricHistory>) {
  const seen = new Set<string>();
  const totals = new Map<string,{platform:string; currency:string; revenue_minor:number; records:number}>();
  const entries = rows(input,'commercial').map((raw,i)=>{
    const row = checkFields(raw,`commercial[${i}]`,
      ['id','content_id','platform','relationship','partner','offer','test_scope','evidence','disclosure','attribution'],
      ['revenue_minor','currency','clicks','leads','conversions']);
    const id = contentId(row.id,'commercial.id');
    uniqueKey(seen,id,'经营');
    const content_id = contentId(row.content_id,'content_id'), channel = platform(row.platform,'platform');
    if (!history.has(contentKey(content_id,channel))) throw new Error('经营归因缺少对应平台的发布记录');
    const count = (key:string) => {
      const value = row[key];
      if (value === undefined) return;
      if (typeof value !== 'number' || !Number.isSafeInteger(value) || value<0) throw new Error(`${key} 必须为非负安全整数`);
      return value;
    };
    const revenue_minor = count('revenue_minor');
    const currency = row.currency === undefined ? undefined : line(row.currency,'currency',3);
    if (revenue_minor !== undefined) {
      if (!currency || !/^[A-Z]{3}$/.test(currency)) throw new Error('实收金额需要三位大写币种代码');
      const key = contentKey(currency,channel);
      const total = totals.get(key) ?? {platform:channel,currency,revenue_minor:0,records:0};
      total.revenue_minor += revenue_minor;
      if (!Number.isSafeInteger(total.revenue_minor)) throw new Error('实收合计超出安全整数范围');
      total.records++;
      totals.set(key,total);
    } else if (currency) throw new Error('缺少实收金额，未知时一并省略币种');
    return {id,content_id,platform:channel,relationship:choice(row.relationship,relationships,'relationship'),
      partner:line(row.partner,'partner'),offer:line(row.offer,'offer'),test_scope:line(row.test_scope,'test_scope'),
      evidence:line(row.evidence,'evidence'),disclosure:line(row.disclosure,'disclosure'),attribution:line(row.attribution,'attribution'),
      clicks:count('clicks'),leads:count('leads'),conversions:count('conversions'),currency,revenue_minor};
  });
  return {entries,totals:[...totals.values()]};
}
