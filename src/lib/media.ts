/** 媒体探测：成片是否可播放、时长是否与时间轴一致、有没有音轨。
 *  走 MP4 box 解析（见 mp4.ts），不依赖全局 ffmpeg —— 项目内的 Playwright ffmpeg
 *  打不开 H.264 MP4，用它做"可播放性"验证只会得到假阴性。*/

import { pathExists } from './fsx.ts';
import { readMp4Info, type Mp4Info } from './mp4.ts';

export interface MediaProbe {
  ok: boolean;
  durationSeconds: number | null;
  hasAudio: boolean;
  hasVideo: boolean;
  raw: string;
  error: string | null;
}

export async function probeMedia(filePath: string): Promise<MediaProbe> {
  if (!(await pathExists(filePath))) {
    return { ok: false, durationSeconds: null, hasAudio: false, hasVideo: false, raw: '', error: `成片不存在: ${filePath}` };
  }
  if (!filePath.toLowerCase().endsWith('.mp4')) {
    return {
      ok: false,
      durationSeconds: null,
      hasAudio: false,
      hasVideo: false,
      raw: '',
      error: 'MP4 结构解析只支持 .mp4 成片；换格式时请同步扩展探测实现',
    };
  }
  const info: Mp4Info = await readMp4Info(filePath);
  const summary = info.ok
    ? `boxes=${info.boxPath.join(' > ')} brands=${info.brands.join(',')} duration=${info.durationSeconds?.toFixed(3)}s video=${info.hasVideo} audio=${info.hasAudio}`
    : `解析失败: ${info.error ?? '未知'}`;
  return {
    ok: info.ok && info.hasVideo,
    durationSeconds: info.durationSeconds,
    hasAudio: info.hasAudio,
    hasVideo: info.hasVideo,
    raw: summary,
    error: info.ok ? null : info.error,
  };
}
