import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { constants, runInNewContext } from 'node:vm';
import { localChromium, localDirectory } from '../../packages/workbench-core/src/config.ts';
import { localEnvironment } from '../../packages/workbench-core/src/process.ts';
import { douyinScript } from '../../packages/workbench-core/src/douyin-draft.ts';

// 离线 Chromium 执行实际脚本：拦截全部请求，只给模拟表单一个同名 URL，不启动平台或读取个人配置。
const root = resolve(import.meta.dirname, '../..');
const scratch = mkdtempSync(join(localDirectory(root, '.scratch/workbench'), 'draft-'));
const artifact = mkdtempSync(join(localDirectory(root, '.workbench/verification'), 'draft-'));
const video = join(scratch, '成片.mp4');
const title = '识字“少一行”怎么办？';
const caption = '先查原图。\n保留 `引号`、${变量} 和正文。\n#截图识字 #开源工具';
const bytes = 'offline test fixture only';
const script = douyinScript({ video, title, caption, sha256: createHash('sha256').update(bytes).digest('hex') });
assert(!/\.press\(|选择封面|上传封面|\.submit\(|\.finish\(|requestSubmit|dispatchEvent/.test(script.replaceAll("page.press(selectors.caption, 'Control+End')", '')));
const cases = {
  rich: 'filled', textarea: 'filled', login: 'human', challenge: 'human', redirect: 'page_changed',
  duplicate: 'page_changed', occupied: 'occupied', failed: 'upload_failed', truncation: 'mismatch',
  missingTag: 'mismatch', pending: 'unconfirmed', expired: 'human', restricted: 'human',
  anonymous: 'page_changed', modal: 'human', restored: 'occupied', existingDraft: 'occupied',
  existingVideo: 'occupied', reuploadOnly: 'unconfirmed', stillUploading: 'unconfirmed',
  delayed: 'filled', fileError: 'upload_failed', delayedTagLoss: 'mismatch', otherVideo: 'occupied',
  existingTitle: 'occupied', replaced: 'invalid_delivery',
};
try {
  Object.assign(process.env, localEnvironment(root, scratch));
  writeFileSync(video, bytes);
  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({ executablePath: localChromium(root) });
  try {
    const page = await browser.newPage({ offline: true, serviceWorkers: 'block' });
    page.setDefaultTimeout(2000);
    const upload = 'https://creator.douyin.com/creator-micro/content/upload';
    let kind = '';
    await page.route('**/*', route => route.request().url() !== upload ? route.abort() : route.fulfill({
      contentType: 'text/html; charset=utf-8', body: `<!doctype html><meta charset="utf-8"><h1>上传视频</h1>
        ${kind !== 'anonymous' ? '<nav>内容管理 作品管理 数据中心</nav>' : ''}
        ${kind === 'login' ? '请先登录' : kind === 'expired' ? '登录已过期，请重新登录' : kind === 'restricted' ? '账号异常，暂时无法发布' : ''}
        ${kind === 'modal' ? '<dialog open>需用户操作</dialog>' : kind === 'restored' ? '你还有上次未发布的视频' : ''}
        <input type="file" accept="video/*" hidden>${kind === 'duplicate' ? '<input type="file" accept=".mp4">' : ''}
        <form hidden><input placeholder="填写作品标题，为作品获得更多流量" ${kind === 'truncation' ? 'maxlength="4"' : ''}>
        ${kind === 'textarea' ? '<textarea placeholder="添加作品简介"></textarea>' : '<div contenteditable="true" class="zone-container"></div>'}
        <button>发布</button><button>定时发布</button></form><p class="long-card-test"></p>
        <script>
          const form = document.querySelector('form');
          const kind = ${JSON.stringify(kind)};
          document.addEventListener('click', () => document.title = 'clicked');
          form.onsubmit = e => { e.preventDefault(); document.title = 'submitted'; };
          document.querySelector('input').onchange = () => {
            history.pushState(null, '', '/creator-micro/content/post/video?enter_from=publish_page' + (kind === 'existingDraft' ? '&draft_id=42' : kind === 'existingVideo' ? '&aweme_id=6' : ''));
            if (kind === 'existingDraft' || kind === 'existingVideo') form.children[0].value = '成片';
            const editor = form.children[1];
            if (kind === 'occupied') editor.innerText = '别覆盖已有文案';
            if (kind === 'existingTitle') form.children[0].value = '留着的标题';
            if (kind === 'delayedTagLoss') editor.oninput = () => setTimeout(() => { editor.innerText = '标签丢失'; }, 70);
            if (kind === 'missingTag') editor.oninput = () => { editor.innerText = editor.innerText.replace('#开源工具', ''); };
            document.querySelector('p').innerText = kind === 'challenge' ? '请完成安全验证' : kind === 'failed' ? '上传失败' : kind === 'pending' ? '上传中 32%' :
              kind === 'reuploadOnly' ? '重新上传' : kind === 'stillUploading' ? '正在上传 32%\\n重新上传' : '成片.mp4\\n视频上传成功\\n重新上传';
            const card = document.querySelector('p');
            if (kind === 'fileError') card.innerText = '上传错误';
            if (kind === 'otherVideo') card.innerText = '上次作品.mp4' + String.fromCharCode(10) + '上传成功';
            if (kind === 'delayed' || kind === 'delayedTagLoss') {
              card.innerText = '重新上传';
              editor.addEventListener('input', () => setTimeout(() => { card.innerText = '上传完成'; }, 160), { once: true });
            }
            form.hidden = false;
          };
        </script>`,
    }));
    for (const [name, expected] of Object.entries(cases)) {
      kind = name;
      let reply = ''; let handoffs = 0; let uploads = 0;
      const tab = {
        cdp: async (method: string) => method === 'Target.getTargetInfo' ? { targetInfo: { browserContextId: 'offline' } } : {},
        snapshot: () => page.content(),
        async goto(url: string) {
          assert.equal(url, upload);
          await page.goto(url);
          if (kind === 'replaced') writeFileSync(video, 'different video');
          if (kind === 'redirect') await page.evaluate(() => history.replaceState(null, '', '/unknown'));
        },
        waitForFunction: (fn: () => boolean, arg: unknown) => page.waitForFunction(fn, arg, { timeout: 750 }),
        evaluate: page.evaluate.bind(page), focus: page.focus.bind(page), fill: page.fill.bind(page), keyboard: page.keyboard,
        async setInputFiles(selector: string, files: string[]) {
          assert.deepEqual([...files], [video]);
          uploads++;
          await page.setInputFiles(selector, [...files]);
        },
      };
      const task = { page: () => tab, handOff: () => { handoffs++; } };
      await runInNewContext('(async () => {' + script + '})()', {
        createTaskSpace: () => task, console: { log: (line: string) => { reply = line; } },
      }, { importModuleDynamically: constants.USE_MAIN_CONTEXT_DEFAULT_LOADER });
      assert.equal(reply, 'WORKBENCH_DOUYIN:' + JSON.stringify(expected), kind);
      assert.equal(handoffs, 1, kind);
      assert.equal(uploads, ['login', 'redirect', 'duplicate', 'expired', 'restricted', 'anonymous', 'modal', 'restored', 'replaced'].includes(kind) ? 0 : 1, kind);
      assert.equal(await page.title(), '', '没有点击或提交表单');
      const fields = await page.evaluate(() => {
        const [title, editor] = document.querySelector('form')!.children;
        return [(title as HTMLInputElement).value, editor instanceof HTMLTextAreaElement ? editor.value : (editor as HTMLElement).innerText];
      });
      if (expected === 'filled') {
        assert.deepEqual(fields, [title, caption]);
        await page.screenshot({ path: join(artifact, kind + '.png') });
      } else if (kind === 'occupied') assert.deepEqual(fields, ['', '别覆盖已有文案']);
      else if (kind === 'existingTitle') assert.deepEqual(fields, ['留着的标题', '']);
      else if (kind === 'otherVideo') assert.deepEqual(fields, ['', '']);
      else if (['existingDraft', 'existingVideo'].includes(kind)) assert.deepEqual(fields, ['成片', '']);
      else if (['human', 'upload_failed'].includes(expected)) assert.deepEqual(fields, ['', '']);
    }
  } finally { await browser.close(); }
  const report = { command: 'node tests/workbench/douyin.e2e.ts', root, cases, fixture: 'offline-only', artifact };
  writeFileSync(join(artifact, 'report.json'), JSON.stringify(report, null, 2));
  console.log('PASS', report);
} finally { rmSync(scratch, { recursive: true, force: true }); }
