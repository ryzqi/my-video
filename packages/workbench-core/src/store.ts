import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type * as S from '../../schema/src/index.ts';
import { SNAPSHOT_FIELDS } from '../../schema/src/index.ts';

interface Rows { niche_seeds:S.Seed; watched_creators:S.Creator; crawl_runs:S.CrawlRun; viral_cases:S.ViralCase; topics:S.Topic; scripts:S.Script; publish_jobs:S.PublishJob; metrics_snapshots:S.MetricsSnapshot; playbooks:S.Playbook }
const columns = {
  niche_seeds: [], watched_creators: ['platform','platform_uid'], crawl_runs:['seed_id'],
  viral_cases:['platform','platform_item_id','creator_id'], topics:['source_viral_id'], scripts:['topic_id','version'],
  publish_jobs:['script_id'], metrics_snapshots:['publish_job_id','checkpoint'], playbooks:['publish_job_id'],
};
const properties:Record<string,string> = {platform:'platform', platform_uid:'platformUid',seed_id:'seedId',platform_item_id:'platformItemId',creator_id:'creatorId',source_viral_id:'sourceViralId',topic_id:'topicId',version:'version',script_id:'scriptId',publish_job_id:'publishJobId',checkpoint:'checkpoint'};
// 桌面桥每次只传一段数据。序号仅索引此固定列表，绝不把外部表名拼入 SQL。
const snapshotTables: Record<Exclude<keyof S.WorkspaceSnapshot, 'settings'>, keyof Rows> = {
  seeds: 'niche_seeds', creators: 'watched_creators', cases: 'viral_cases', topics: 'topics', scripts: 'scripts',
  publishJobs: 'publish_jobs', metrics: 'metrics_snapshots', playbooks: 'playbooks', crawlRuns: 'crawl_runs',
};
const pageBytes = 6_000_000;
const fragmentChars = 1_500_000; // UTF-8 每码点最多四字节。

export class WorkbenchStore {
  readonly db:DatabaseSync;
  constructor(path:string) {
    if(path !== ':memory:') mkdirSync(dirname(path),{recursive:true});
    this.db = new DatabaseSync(path);
    try {
      this.db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
      // 桌面每次读取一页都会重开连接；已有库不能重复执行迁移或改写版本号。
      const version = this.db.prepare('PRAGMA user_version').get()?.user_version;
      if (version === 0) {
        this.db.exec('PRAGMA journal_mode=WAL');
        const sql = readFileSync(new URL('../../schema/migrations/001_initial.sql', import.meta.url), 'utf8');
        this.transaction(() => this.db.exec(sql));
      } else if (version !== 1) {
        throw new Error('不支持此资料库版本，请使用与资料库匹配的工作台。');
      }
    } catch (error) {
      this.db.close();
      throw error;
    }
  }
  transaction<T>(operation:()=>T):T {
    this.db.exec('BEGIN IMMEDIATE');
    try { const result=operation(); this.db.exec('COMMIT'); return result; }
    catch(error) { this.db.exec('ROLLBACK'); throw error; }
  }
  snapshotPage(cursor: S.SnapshotCursor, settings: S.WorkbenchSettings): S.SnapshotPage {
    if (!SNAPSHOT_FIELDS[cursor.table]) throw new Error('资料分页游标无效。');
    const part: S.WorkspaceSnapshot = { seeds: [], creators: [], cases: [], topics: [], scripts: [],
      publishJobs: [], metrics: [], playbooks: [], crawlRuns: [], settings };
    let bytes = 0;
    for (let table = cursor.table; table < SNAPSHOT_FIELDS.length; table++) {
      const key = SNAPSHOT_FIELDS[table];
      const name = snapshotTables[key];
      const offset = table === cursor.table ? cursor.offset ?? 0 : 0;
      let after = table === cursor.table ? cursor.after : 0;
      // 超过一页的记录不整行送进 Node。SQLite 按码点切 TEXT，中文和 emoji 不会拆成半个字符。
      const rows = this.db.prepare(`SELECT rowid, CASE WHEN octet_length(data) <= ? THEN data END AS data
        FROM ${name} WHERE rowid > ? ORDER BY rowid`).iterate(pageBytes, after);
      for (const row of rows) {
        if (typeof row.rowid !== 'number') throw new Error('工作台记录格式异常。');
        if (row.data === null) {
          if (bytes) return { part, next: { table, after } };
          const chunk = this.db.prepare(`SELECT substr(data, ?, ?) AS piece, length(data) AS total FROM ${name} WHERE rowid = ?`)
            .get(offset + 1, fragmentChars, row.rowid);
          if (typeof chunk?.piece !== 'string' || !chunk.piece || typeof chunk.total !== 'number') throw new Error('资料分片游标无效。');
          const end = offset + fragmentChars;
          const next = end < chunk.total ? { table, after, offset: end } : { table, after: row.rowid };
          return { part, fragment: chunk.piece, next };
        }
        if (offset || typeof row.data !== 'string') throw new Error('工作台记录或分片游标无效。');
        const size = Buffer.byteLength(row.data) + 1;
        if (bytes && bytes + size > pageBytes) return { part, next: { table, after } };
        part[key].push(JSON.parse(row.data));
        bytes += size;
        after = row.rowid;
      }
      if (offset) throw new Error('未找到继续读取的记录。');
    }
    return { part, next: null };
  }
  all<K extends keyof Rows>(table:K,search?:string):Rows[K][] {
    if(search && (table==='viral_cases'||table==='topics')) {
      const query=search.trim().split(/\s+/u).filter(Boolean).map(s=>'"'+s.replaceAll('"','""')+'"').join(' AND ');
      if(!query) return [];
      return this.db.prepare(`SELECT data FROM ${table} WHERE id IN (SELECT id FROM ${table==='topics'?'topics_fts':'cases_fts'} WHERE text MATCH ? ) OR instr(data,?) > 0 ORDER BY rowid`).all(query,search).map(row=>JSON.parse(String(row.data)));
    }
    return this.db.prepare(`SELECT data FROM ${table} ORDER BY rowid`).all().map(row=>JSON.parse(String(row.data)));
  }
  byPlatform<K extends 'watched_creators' | 'viral_cases'>(table: K, platform: S.Platform, key: string): Rows[K] | undefined {
    const column = table === 'watched_creators' ? 'platform_uid' : 'platform_item_id';
    const row = this.db.prepare(`SELECT data FROM ${table} WHERE platform=? AND ${column}=?`).get(platform, key);
    return row ? JSON.parse(String(row.data)) : undefined;
  }
  get<K extends keyof Rows>(table:K,id:string):Rows[K] {
    const row=this.db.prepare(`SELECT data FROM ${table} WHERE id=?`).get(id);
    if(!row) throw new Error(`${table}: 记录不存在`);
    return JSON.parse(String(row.data));
  }
  put<K extends keyof Rows>(table:K,row:Rows[K]):Rows[K] {
    const extra=columns[table];
    const data:Record<string,unknown>=JSON.parse(JSON.stringify(row));
    const values=extra.map(column=>{const value=data[properties[column]]; if(value===null||typeof value==='string'||typeof value==='number')return value; throw new Error(`无效数据库字段 ${column}`);});
    const names=['id',...extra,'data'];
    this.db.prepare(`INSERT INTO ${table} (${names.join(',')}) VALUES (${names.map(()=>'?').join(',')}) ON CONFLICT(id) DO UPDATE SET ${names.slice(1).map(n=>`${n}=excluded.${n}`).join(',')}`).run(row.id,...values,JSON.stringify(row));
    return row;
  }
  close():void {this.db.close();}
}
