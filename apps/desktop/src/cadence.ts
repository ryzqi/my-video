import type { Platform, PublishJob, Script, Topic, WorkbenchSettings } from '../../../packages/schema/src/index.ts';

export function localDay(date = new Date()): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return [date.getFullYear(), two(date.getMonth() + 1), two(date.getDate())].join('-');
}

// 先拿本机日历日，再只对年月日做运算，不因时区或夏令时跨到前一天。
export function weekOf(day: string, offset = 0): string[] {
  const cursor = new Date(day + 'T00:00:00Z');
  cursor.setUTCDate(cursor.getUTCDate() - (cursor.getUTCDay() + 6) % 7 + 7 * offset);
  return Array.from({ length: 7 }, () => {
    const key = cursor.toISOString().slice(0, 10);
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    return key;
  });
}

type Version = Pick<Script, 'topicId' | 'id' | 'version' | 'qaPassed'>;
type Schedule = {
  topics: (Pick<Topic, 'id' | 'scheduledDate' | 'status'> & { targetPlatforms: readonly Platform[] })[];
  scripts: Version[];
  publishJobs: Pick<PublishJob, 'scriptId' | 'platform' | 'status'>[];
  settings: Pick<WorkbenchSettings, 'dailyDouyin' | 'weeklyXhs'>;
};

export function latestScripts<T extends Version>(scripts: readonly T[]): Map<string, T> {
  const latest = new Map<string, T>();
  for (const script of scripts) {
    if ((latest.get(script.topicId)?.version ?? -1) < script.version) latest.set(script.topicId, script);
  }
  return latest;
}

export function cadence({ topics, scripts, publishJobs, settings }: Schedule) {
  const latest = latestScripts(scripts);
  const topicByScript = new Map(scripts.map(script => [script.id, script.topicId]));
  const published = { douyin: new Set<string>(), xiaohongshu: new Set<string>() };
  for (const job of publishJobs) {
    const topicId = topicByScript.get(job.scriptId);
    if (job.status === 'published' && topicId) published[job.platform].add(topicId);
  }
  const scheduled = new Map<string, number>();
  const stock = { douyin: 0, xiaohongshu: 0 };
  for (const topic of topics) {
    const day = topic.scheduledDate?.slice(0, 10);
    if (day) scheduled.set(day, (scheduled.get(day) ?? 0) + 1);
    if (topic.status !== 'production' && topic.status !== 'publish_pending') continue;
    const script = latest.get(topic.id);
    if (!script?.qaPassed) continue;
    for (const platform of topic.targetPlatforms) {
      if (!published[platform].has(topic.id)) stock[platform]++;
    }
  }
  const minimum = { douyin: settings.dailyDouyin * 3, xiaohongshu: Math.ceil(settings.weeklyXhs * 3 / 7) };
  return { scheduled, stock, minimum };
}
