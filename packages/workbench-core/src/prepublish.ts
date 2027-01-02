import { editorFlow } from './publishing-editor.ts';
import { randomUUID } from 'node:crypto';
import { isPrepublishState, isRecord } from '../../schema/src/guards.ts';
import type { PrepublishResult, ProductionResult } from '../../schema/src/index.ts';
import { loadRuntimeConfig } from './config.ts';
import { douyinFlow } from './douyin-draft.ts';
import { DOUYIN_CONFIRMED, egoRunner, PREPUBLISH_MARKER } from './ego-runner.ts';
import { readPublishingMaterial, type PublishingMaterial } from './publishing-material.ts';

export async function preparePrepublish(root: string, receipt: ProductionResult, digest: unknown): Promise<PrepublishResult> {
  const both = (state: PrepublishResult['douyin']): PrepublishResult => ({ douyin: state, xiaohongshu: state });
  let run;
  try { run = egoRunner(loadRuntimeConfig(root), 'prepublish'); } catch { return both('unavailable'); }
  let material;
  try { material = await readPublishingMaterial(root, receipt, digest); } catch { return both('invalid_delivery'); }
  try {
    const result = await run(prepublishScript(material));
    if (isRecord(result) && isPrepublishState(result.douyin) && isPrepublishState(result.xiaohongshu)) return { douyin: result.douyin, xiaohongshu: result.xiaohongshu };
    return both('interrupted');
  } catch { return both('interrupted'); }
}

// 一个任务空间保留两端结果页。只允许视频、图文、标题、正文与话题操作。
export function prepublishScript(material: PublishingMaterial) {
  return String.raw`const task = await createTaskSpace('视频预发布 ${randomUUID().slice(0, 8)}');
const result = { douyin: 'not_started', xiaohongshu: 'not_started' };
async function unchanged(files, hashes) {
  const { createReadStream } = await import('node:fs');
  const { createHash } = await import('node:crypto');
  for (let i = 0; i < files.length; i++) {
    const hash = createHash('sha256');
    for await (const bytes of createReadStream(files[i])) hash.update(bytes);
    if (hash.digest('hex') !== hashes[i]) return false;
  }
  return true;
}
async function control(page, labels, scope) {
  await page.snapshot();
  return page.evaluate(({ labels, scope }) => {
    const selector = 'button, [role="button"], [role="tab"], .tab, .header-tab, .creator-tab';
    const nodes = [...document.querySelectorAll(selector)];
    for (const label of labels) {
      const matches = nodes.map((el, index) => ({ el, index })).filter(({ el }) => {
        if (scope && !el.closest(scope) || el.textContent.trim() !== label) return false;
        const rect = el.getBoundingClientRect();
        const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
        return rect.width > 0 && rect.height > 0 && getComputedStyle(el).visibility !== 'hidden' && hit && el.contains(hit);
      });
      if (matches.length === 1) return selector + ' >> nth=' + matches[0].index;
    }
    return null;
  }, { labels, scope: scope || '' });
}
async function xhs(page) {
  ${xhsFlow(material.xiaohongshu)}
}
try {
  const page = task.page('p1');
  result.douyin = await (async () => { ${douyinFlow(material.douyin)} })();
  if (result.douyin === 'filled') {
    console.log('${DOUYIN_CONFIRMED}');
    result.xiaohongshu = await xhs(await task.newPage());
  }
} catch {
  if (result.douyin === 'not_started') result.douyin = 'interrupted';
  else if (result.douyin === 'filled' && result.xiaohongshu === 'not_started') result.xiaohongshu = 'interrupted';
}
await task.handOff();
console.log('${PREPUBLISH_MARKER}' + JSON.stringify(result));`;
}

export function xhsFlow(draft: PublishingMaterial['xiaohongshu']) {
  return String.raw`const draft = ${JSON.stringify(draft)};
const selectors = {
  files: 'input[type="file"][accept*="image" i], input[type="file"][accept*=".jpg" i]',
  title: 'input[placeholder*="标题"]',
  caption: '.tiptap[contenteditable="true"], .ql-editor[contenteditable="true"], [contenteditable="true"][data-placeholder*="正文"], textarea[placeholder*="正文"]',
  previews: '.img-container .format-img img.preview, .img-preview img, .image-item img, [class*="img-preview"] img, .image-list img',
};
${editorFlow('xiaohongshu')}
function inspect({ stage, selectors, draft, waiting }) {
  const visible = el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden';
  const all = key => [...document.querySelectorAll(selectors[key])];
  const editors = all('caption'), titles = all('title');
  const text = (document.body?.innerText || '').replace(editors[0]?.innerText || '', '');
  const value = () => {
    if (/扫码登录|登录已过期|请先登录|手机号登录|安全验证|人机验证|滑块验证|请完成验证|captcha/i.test(text) || /\/(?:login|verify)(?:\/|$)/.test(location.pathname)) return 'human';
    if (location.origin !== 'https://creator.xiaohongshu.com' || !/^\/publish\/publish\/?$/.test(location.pathname)) return 'page_changed';
    if ([...new URLSearchParams(location.search).keys()].some(key => /draft|note.?id|edit|post.?id/i.test(key)) || /恢复草稿|上次未发布|继续编辑草稿/.test(text)) return 'occupied';
    if (/上传失败|图片处理失败|图片格式不支持/.test(text)) return 'upload_failed';
    if ([...document.querySelectorAll('dialog[open], [role="dialog"], iframe[src*="captcha"]')].some(visible)) return 'human';
    if (titles.length > 1 || editors.length > 1) return 'page_changed';
    const t = titles[0], e = editors[0];
    const body = e ? (e.value ?? e.innerText).trim() : '';
    const previews = all('previews').filter(visible);
    if (stage === 'attach') {
      if (body || t?.value.trim() || previews.length) return 'occupied';
      const files = all('files');
      if (!files.length) {
        const tabs = [...document.querySelectorAll('button, [role="tab"], .creator-tab')].filter(el => {
          const rect = el.getBoundingClientRect();
          const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
          return visible(el) && hit && el.contains(hit);
        });
        return tabs.some(el => ['上传图文', '发布图文'].includes(el.textContent.trim())) ? 'tab' : 'waiting';
      }
      return files.length === 1 && !files[0].disabled && !files[0].files.length ? 'ready' : 'page_changed';
    }
    if (!t || !e || !visible(t) || !visible(e) || t.disabled || t.readOnly || e.disabled || e.readOnly) return 'waiting';
    if (stage === 'form') return body || t.value.trim() ? 'occupied' : previews.length === 5 && previews.every(img => img.complete && img.naturalWidth > 0) ? 'ready' : 'waiting';
    if (t.value !== draft.title) return 'mismatch';
    if (stage === 'focus') return body ? 'occupied' : 'ready';
    if (stage === 'write') return !body && document.activeElement === e ? 'ready' : 'page_changed';
    const normalize = value => value.replace(/[\u200b\ufeff]/g, '').replace(/\s+/g, ' ').trim();
    if (e.matches('.ProseMirror')) {
      const tags = [...e.querySelectorAll('a[contenteditable="false"]')].map(el => el.innerText.replaceAll('[话题]#','').trim());
      if (tags.join(' ') !== draft.caption.split('\n').at(-1)) return 'mismatch';
    }
    if (normalize(body.replaceAll('[话题]#','')) !== normalize(draft.caption)) return 'mismatch';
    if (/正在上传|上传中|处理中/.test(text) || previews.length !== 5 || previews.some(img => !img.complete || !img.naturalWidth)) return 'waiting';
    const names = draft.images.map(file => file.split(/[\\/]/).at(-1));
    const input = all('files')[0];
    if (input?.files.length && [...input.files].some((file, i) => file.name !== names[i])) return 'mismatch';
    if (previews.some((img, i) => /\.jpg$/i.test(img.alt) && img.alt !== names[i])) return 'mismatch';
    return 'filled';
  };
  const state = value();
  return waiting ? state !== 'waiting' : state;
}
async function check(stage, timeout) {
  const args = { stage, selectors, draft };
  if (timeout) await page.waitForFunction(inspect, { ...args, waiting: true }, { timeout });
  await page.snapshot();
  return page.evaluate(inspect, args);
}
let fallback = 'page_changed';
try {
  await page.snapshot();
  await openForm('https://creator.xiaohongshu.com/publish/publish?source=official&target=image');
  let state = await check('attach', 15000);
  if (state === 'tab') {
    const tab = await control(page, ['上传图文', '发布图文']);
    if (!tab) return 'page_changed';
    await page.click(tab);
    state = await check('attach', 15000);
  }
  if (state !== 'ready') return state;
  if (!await unchanged(draft.images, draft.hashes)) return 'invalid_delivery';
  state = await check('attach');
  if (state !== 'ready') return state;
  fallback = 'unconfirmed';
  await page.setInputFiles(selectors.files, draft.images);
  state = await check('form', 120000);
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
  state = await check('result', 120000);
  return state === 'waiting' ? fallback : state;
} catch { return fallback; }`;
}
