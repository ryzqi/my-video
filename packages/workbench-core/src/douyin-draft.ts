import { editorFlow } from './publishing-editor.ts';
import { randomUUID } from 'node:crypto';
import { isDouyinDraftState } from '../../schema/src/guards.ts';
import type { DouyinDraftState, ProductionResult } from '../../schema/src/index.ts';
import { loadRuntimeConfig } from './config.ts';
import { DRAFT_MARKER, egoRunner } from './ego-runner.ts';
import { readPublishingMaterial } from './publishing-material.ts';

interface Draft { video: string; sha256: string; title: string; caption: string }

// 不扫描「最新文件」，也不从 Markdown 猜字段。按本期 verify 摘要重验，并与公开文案逐字对照。
export async function readDouyinDraft(root: string, receipt: ProductionResult, digest: unknown): Promise<Draft> {
  return (await readPublishingMaterial(root, receipt, digest, false)).douyin;
}

export async function prepareDouyin(root: string, receipt: ProductionResult, digest: unknown): Promise<DouyinDraftState> {
  let run;
  try { run = egoRunner(loadRuntimeConfig(root), 'draft'); }
  catch { return 'unavailable'; }
  let draft;
  try { draft = await readDouyinDraft(root, receipt, digest); }
  catch { return 'invalid_delivery'; }
  try {
    const state = await run(douyinScript(draft));
    return isDouyinDraftState(state) ? state : 'interrupted';
  } catch { return 'interrupted'; } // 可能已上传；不重试，不将浏览器失败误报为制作失败。
}

// 只允许一个新空间、一次选文件、填写两个字段。点击仅用于添加同名话题，不提交、不存草稿。
export function douyinScript(draft: Draft) {
  return String.raw`const task = await createTaskSpace('抖音新片待人工发布 ${randomUUID().slice(0, 8)}');
const page = task.page('p1');
const result = await (async () => { ${douyinFlow(draft)} })();
await task.handOff();
console.log('${DRAFT_MARKER}' + JSON.stringify(result));`;
}

export function douyinFlow(draft: Draft) {
  return String.raw`const draft = ${JSON.stringify(draft)};
const selectors = {
  video: 'input[type="file"][accept*="video" i], input[type="file"][accept*=".mp4" i], input.upload-btn-input[type="file"]:not([accept*="image" i])',
  title: 'input[placeholder*="作品标题"], .title-input input:not([type="hidden"])',
  caption: '.zone-container[contenteditable="true"], .editor-kit-editor-container [contenteditable="true"], [contenteditable="true"][data-placeholder*="简介"], textarea[placeholder*="简介"]',
};
${editorFlow('douyin')}
function inspect({ stage, selectors, waiting, title, caption }) {
  const state = () => {
    const visible = el => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
    const regions = selector => [...document.querySelectorAll(selector)].filter(visible);
    const editorText = document.querySelector(selectors.caption)?.innerText;
    const text = (document.body?.innerText || '').replace(editorText || '', '');
    if (/登录已过期|重新登录|登录失效|未登录|扫码登录|登录后|请先登录|验证码登录|手机号登录|账号异常|账号受限|无法发布|暂无权限|安全验证|人机验证|滑块验证|请完成验证|拖动滑块|captcha/i.test(text)
        || /^\/(?:login|passport|verify)(?:\/|$)/.test(location.pathname)) return 'human';
    if (location.origin !== 'https://creator.douyin.com' || !/^\/creator-micro\/content\/(?:upload|publish|post\/video)\/?$/.test(location.pathname)) return 'page_changed';
    if (/上传失败|上传错误|转码失败|视频处理失败|不支持该格式/.test(text)) return 'upload_failed';
    if (/恢复草稿|继续编辑草稿|是否恢复上次|上次未发布|继续上次编辑/.test(text)) return 'occupied';
    const params = new URLSearchParams(location.search);
    for (const [key, value] of params) {
      if (/draft|aweme|edit|item.?id|video.?id|post.?id/i.test(key) || /^(draft|edit)$/i.test(value)) return 'occupied';
      if (!['enter_from', 'media_type', 'type', 'default-tab'].includes(key) || (key === 'type' && value !== 'new') || (key === 'media_type' && value !== 'video')) return 'page_changed';
    }
    if (location.hash) return 'page_changed';
    if (regions('dialog[open], [role="dialog"], [aria-modal="true"], iframe[src*="captcha"]').length) return 'human';
    const all = key => [...document.querySelectorAll(selectors[key])];
    if (stage === 'attach') {
      if (!/\/upload\/?$/.test(location.pathname)) return 'page_changed';
      if ([...all('title'), ...all('caption')].some(el => el.getClientRects().length || (el.value ?? el.textContent).trim())) return 'occupied';
      const files = all('video');
      if (!files.length || !/上传视频|直接将视频文件拖入/.test(text)) return 'waiting';
      if (!/内容管理|作品管理|数据中心|退出登录/.test(text) && !regions('[class*="avatar" i] img, img[class*="avatar" i]').length) return 'waiting';
      if (files.length !== 1 || files[0].disabled || files[0].files.length) return 'page_changed';
      return 'ready';
    }
    const cards = regions('[class*="long-card"], .progress-div, [class*="upload-status"]');
    const lines = cards.flatMap(card => card.innerText.split(/\r?\n/).map(line => line.trim()));
    if (lines.some(line => /\.(mp4|mov|avi|mkv|webm)$/i.test(line) && line !== '成片.mp4')) return 'occupied';
    const titles = all('title'), editors = all('caption');
    if (titles.length > 1 || editors.length > 1) return 'page_changed';
    const t = titles[0], e = editors[0];
    if (![t,e].every(el => el && el.getClientRects().length && !el.disabled && !el.readOnly)) return 'waiting';
    const normalize = value => value.replace(/[\u200b\ufeff]/g, '').replace(/\s+/g, ' ').trim();
    const body = normalize(e.value ?? e.innerText);
    if (stage === 'form') return body || !['', '成片', '成片.mp4'].includes(t.value.trim()) ? 'occupied' : 'ready';
    if (t.value !== title) return 'mismatch';
    if (stage === 'focus') return body ? 'occupied' : 'ready';
    if (stage === 'write') return !body && document.activeElement === e ? 'ready' : 'page_changed';
    if (body !== normalize(caption)) return 'mismatch';
    if (e.matches('.editor-kit-container')) {
      const tags = [...e.querySelectorAll('[data-mention="#"]')].map(el => normalize(el.innerText));
      if (tags.join(' ') !== caption.split('\n').at(-1)) return 'mismatch';
    }
    // 发布页底部常驻“如作品还在上传中”提示，只检查本片进度区。
    if (lines.some(line => /正在上传|上传中|取消上传|文件解析中|正在转码|转码中/.test(line))) return 'waiting';
    const video = document.querySelector('video');
    if (video?.error) return 'unconfirmed';
    if (location.pathname.endsWith('/post/video') && lines.includes('重新上传') && lines.includes('添加音乐')
        && video?.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0 && video.duration > 0
        && Number.isFinite(video.duration) && video.currentSrc.startsWith('https://')) return 'filled';
    // “重新上传”在进度更新之前也会出现。继续等明确结果，期间反复核对文案和话题。
    return lines.some(line => /^(?:视频)?上传(?:成功|完成)$/.test(line)) ? 'filled' : 'waiting';
  };
  const value = state();
  return waiting ? value !== 'waiting' : value;
}
async function check(stage, timeout) {
  const args = { stage, selectors };
  if (stage !== 'attach' && stage !== 'form') args.title = draft.title;
  if (stage === 'result') args.caption = draft.caption;
  if (timeout) await page.waitForFunction(inspect, { ...args, waiting: true }, { timeout });
  await page.snapshot();
  return page.evaluate(inspect, args);
}
let fallback = 'page_changed';
async function fill() {
  await page.snapshot();
  await openForm('https://creator.douyin.com/creator-micro/content/upload');
  let state = await check('attach', 15000);
  if (state !== 'ready') return state;
  // 打开浏览器期间操作者可能又编辑了成片。选文件前重新比对，不把哈希或路径送进页面。
  fallback = 'invalid_delivery';
  const { createReadStream } = await import('node:fs');
  const { createHash } = await import('node:crypto');
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(draft.video)) hash.update(bytes);
  if (hash.digest('hex') !== draft.sha256) return 'invalid_delivery';
  fallback = 'page_changed';
  state = await check('attach');
  if (state !== 'ready') return state;
  fallback = 'unconfirmed';
  await page.setInputFiles(selectors.video, [draft.video]);
  state = await check('form', 60000);
  if (state !== 'ready') return state;
  await page.fill(selectors.title, draft.title);
  state = await check('focus');
  if (state !== 'ready') return state;
  await page.focus(selectors.caption);
  state = await check('write');
  if (state !== 'ready') return state;
  fallback = 'mismatch';
  if (!await writeCaption()) return 'mismatch';
  fallback = 'unconfirmed';
  return check('result', 180000);
}
let result;
try { result = await fill(); } catch { result = fallback; }
return result === 'waiting' ? fallback : result;`;
}
