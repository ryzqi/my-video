import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { constants, runInNewContext } from 'node:vm';
import { localChromium, localDirectory } from '../../packages/workbench-core/src/config.ts';
import { localEnvironment } from '../../packages/workbench-core/src/process.ts';
import { readEgoReceipt, PREPUBLISH_MARKER } from '../../packages/workbench-core/src/ego-runner.ts';
import { readPublishingMaterial } from '../../packages/workbench-core/src/publishing-material.ts';
import { parseProductionResult } from '../../packages/schema/src/guards.ts';
import { prepublishScript } from '../../packages/workbench-core/src/prepublish.ts';
import { LIFE_NOTE_FILES } from '../../src/life/delivery.ts';
import type { PrepublishResult } from '../../packages/schema/src/index.ts';

const root = resolve(import.meta.dirname, '../..');
const scratch = mkdtempSync(join(localDirectory(root, '.scratch/workbench'), 'prepublish-'));
const artifact = mkdtempSync(join(localDirectory(root, '.workbench/verification'), 'prepublish-'));
const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZWUAAAAASUVORK5CYII=', 'base64');
const hash = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');
const video = join(scratch, '成片.mp4');
const images = LIFE_NOTE_FILES.map(file => join(scratch, file));
const material = {
  douyin: { video, sha256: hash('video fixture'), title: '标题保持“原样”', caption: '步骤一。\n步骤二。\n#真实话题 #原样保留' },
  xiaohongshu: { images, hashes: images.map(() => hash(image)), title: '独立的五页笔记', caption: '笔记独立成文。\n先核对，再照着做。\n#图文笔记 #原样保留' },
};
const requested = process.argv.slice(2);
assert(requested.every(id => /^pi-[a-z0-9-]+$/.test(id)));
assert(!/\.press\(|\.submit\(|requestSubmit|\.finish\(/.test(prepublishScript(material).replaceAll("page.press(selectors.caption, 'Control+End')", '')));
assert.doesNotMatch(prepublishScript(material), /选择封面|编辑封面|上传封面|material\.cover/);
const cases: Record<string, PrepublishResult> = requested.length
  ? Object.fromEntries(requested.map(id => [id, { douyin: 'filled', xiaohongshu: 'filled' } as const]))
  : {
  'xhs-interruption': { douyin: 'filled', xiaohongshu: 'interrupted' },
  'xhs-rich': { douyin: 'filled', xiaohongshu: 'filled' },
  'dy-rich': { douyin: 'filled', xiaohongshu: 'filled' },
  'dy-ambiguous': { douyin: 'mismatch', xiaohongshu: 'not_started' },
  'dy-missing': { douyin: 'mismatch', xiaohongshu: 'not_started' },
  'dy-preview-error': { douyin: 'unconfirmed', xiaohongshu: 'not_started' },
  complete: { douyin: 'filled', xiaohongshu: 'filled' },
  textarea: { douyin: 'filled', xiaohongshu: 'filled' },
  'xhs-tab': { douyin: 'filled', xiaohongshu: 'filled' },
  'xhs-hydration': { douyin: 'filled', xiaohongshu: 'filled' },
  'xhs-ghost-hydration': { douyin: 'filled', xiaohongshu: 'filled' },
  'xhs-hidden-tab': { douyin: 'filled', xiaohongshu: 'filled' },
  'dy-login': { douyin: 'human', xiaohongshu: 'not_started' },
  'xhs-login': { douyin: 'filled', xiaohongshu: 'human' },
  'xhs-occupied': { douyin: 'filled', xiaohongshu: 'occupied' },
  'xhs-failed': { douyin: 'filled', xiaohongshu: 'upload_failed' },
  'xhs-missing': { douyin: 'filled', xiaohongshu: 'unconfirmed' },
  'xhs-truncated': { douyin: 'filled', xiaohongshu: 'mismatch' },
  'xhs-topic-loss': { douyin: 'filled', xiaohongshu: 'mismatch' },
  'xhs-reordered': { douyin: 'filled', xiaohongshu: 'mismatch' },
  'xhs-challenge': { douyin: 'filled', xiaohongshu: 'human' },
  'xhs-replaced': { douyin: 'filled', xiaohongshu: 'invalid_delivery' },
  'xhs-redirect': { douyin: 'filled', xiaohongshu: 'page_changed' },
};
try {
  Object.assign(process.env, localEnvironment(root, scratch));
  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({ executablePath: localChromium(root) });
  try {
    for (const [kind, expected] of Object.entries(cases)) {
      const delivery = requested.includes(kind);
      if (delivery) {
        const verified = JSON.parse(execFileSync(process.execPath, ['src/life/cli.ts', 'verify', '--id', kind], { cwd: root, encoding: 'utf8' }));
        const source = await readPublishingMaterial(root, parseProductionResult(verified, kind), verified.delivery_sha256);
        // 离线页只打开测试目录副本，交付原件不作为任何测试的写入目标。
        copyFileSync(source.douyin.video, video);
        source.xiaohongshu.images.forEach((src, i) => copyFileSync(src, images[i]));
        Object.assign(material.douyin, source.douyin, { video });
        Object.assign(material.xiaohongshu, source.xiaohongshu, { images });
      } else {
        writeFileSync(video, 'video fixture');
        for (const file of images) writeFileSync(file, image);
      }
      const script = prepublishScript(material);
      const dyLabels = material.douyin.caption.split('\n').at(-1)!.split(' ').map(tag => tag.slice(1));
      const xhsLabels = material.xiaohongshu.caption.split('\n').at(-1)!.split(' ');
      const labels = (values: string[]) => JSON.stringify(values).replaceAll('<', '\\u003c');
      const context = await browser.newContext({ offline: true, serviceWorkers: 'block' });
      let uploads = 0; let notes = 0; let handoffs = 0; let opened = 0; const replies: string[] = [];
      const clicks: string[] = [];
      const denied: string[] = [];
      await context.route('**/*', route => {
        const url = new URL(route.request().url());
        if (!['creator.douyin.com', 'creator.xiaohongshu.com'].includes(url.hostname)) return route.abort();
        const dy = url.hostname === 'creator.douyin.com';
        const body = dy ? `<h1>上传视频</h1><nav>内容管理 数据中心</nav>
          ${kind === 'dy-login' ? '<p>请先登录</p>' : ''}
          <input type="file" accept="video/*" hidden><form hidden><input placeholder="作品标题"><div class="zone-container" contenteditable="true"></div>
          <button type="button">选择封面</button><button>发布</button><button>定时发布</button></form>
          <p class="upload-status"></p>
          <script>
            const kind = ${JSON.stringify(kind)};
            document.querySelector('input[type=file]').onchange = () => {
              document.querySelector('form').hidden = false;
              const card = document.querySelector('.upload-status');
              card.innerText = '视频上传成功';
              if (!${delivery} && !['dy-rich','dy-missing','dy-ambiguous','dy-preview-error'].includes(kind)) return;
              history.pushState(null,'','/creator-micro/content/post/video?enter_from=publish_page');
              card.innerText = '添加音乐' + String.fromCharCode(10) + '重新上传';
              const video = document.createElement('video');
              document.body.append('点击发布后，如作品还在上传中，请勿关闭页面，等待上传发布完成。', video);
              const values = { readyState:4, duration:65.2, videoWidth:1080, videoHeight:1920, currentSrc:'https://example.org/video.mp4', error:kind==='dy-preview-error'?{code:4}:null };
              for(const [k,value] of Object.entries(values)) Object.defineProperty(video,k,{value});
              const editor = document.querySelector('.zone-container');
              editor.classList.add('editor-kit-container');
              const topic = document.createElement('div');
              topic.className = 'toolbar-button-test'; topic.innerText='#添加话题';
              topic.onmousedown = event => event.preventDefault();
              topic.onclick = () => { editor.focus(); document.execCommand('insertText',false,'#'); };
              document.body.append(topic);
              editor.oninput = () => {
                const label=editor.innerText.split('#').at(-1);
                if (!${labels(dyLabels)}.includes(label)) return;
                const choice=document.createElement('div'); choice.className='tag-hash-view-name-test';
                choice.innerText=kind==='dy-missing' ? label+'相关' : label;
                choice.onclick=()=>{
                  const end = editor.lastChild.lastChild || editor.lastChild;
                  end.textContent=end.textContent.slice(0,-label.length-1);
                  const tag=document.createElement('span'); tag.dataset.mention='#';tag.contentEditable='false';tag.innerText=' #'+label+' ';
                  editor.append(tag,' ');choice.remove();editor.focus();
                  const r=document.createRange();r.selectNodeContents(editor);r.collapse(false);
                  getSelection().removeAllRanges();getSelection().addRange(r);
                };
                document.body.append(choice);
                if (kind === 'dy-ambiguous') document.body.append(choice.cloneNode(true));
              };
            };
          </script>` : `<h1>发布图文</h1>${kind === 'xhs-login' ? '<p>扫码登录</p>' : ''}
          ${kind === 'xhs-tab' || kind === 'xhs-hidden-tab' ? (kind === 'xhs-hidden-tab' ? '<div class="creator-tab" style="position:absolute;left:-9999px">上传图文</div>' : '') + '<div class="creator-tab" id="tab" role="tab">上传图文</div>' : kind === 'xhs-hydration' ? '' : kind === 'xhs-ghost-hydration' ? '<div class="creator-tab" style="position:absolute;left:-9999px">上传图文</div>' : '<input type="file" accept="image/*" multiple>'}
          <form hidden><input placeholder="填写标题" ${kind === 'xhs-truncated' ? 'maxlength="3"' : ''}>
          ${kind === 'textarea' ? '<textarea placeholder="填写正文"></textarea>' : '<div class="tiptap" contenteditable="true"></div>'}
          <button>发布</button><button>定时发布</button></form><div class="image-list"></div><p id="state"></p>
          <script>
            const form = document.querySelector('form'), editor = form.children[1];
            if (${JSON.stringify(kind)} === 'xhs-occupied') { form.hidden = false; editor.innerText = '用户的旧稿'; }
            const rich = ${delivery || kind === 'xhs-rich'};
            if (rich) {
              editor.classList.add('ProseMirror');
              document.querySelector('.image-list').outerHTML = '<div class="img-container"><div class="format-img"></div></div>';
              editor.oninput = () => {
                const label = '#' + editor.innerText.split('#').at(-1);
                if (!${labels(xhsLabels)}.includes(label)) return;
                const menu = document.createElement('div'); menu.className = 'items';
                menu.innerHTML = '<div class="item"><span class="name"></span></div>'.repeat(2);
                menu.firstChild.firstChild.innerText = label + '相关';
                menu.lastChild.firstChild.innerText = label;
                menu.lastChild.onclick = () => {
                  const last = editor.lastChild.lastChild || editor.lastChild;
                  last.textContent = last.textContent.slice(0,-label.length);
                  const tag = document.createElement('a');
                  tag.contentEditable = 'false'; tag.innerText = label + '[话题]#';
                  editor.append(tag,' '); menu.remove(); editor.focus();
                };
                document.body.append(menu);
              };
            }
            function attach(input) { input.onchange = () => {
              form.hidden = false;
              let files = [...input.files];
              if (${JSON.stringify(kind)} === 'xhs-reordered') files.reverse();
              if (${JSON.stringify(kind)} === 'xhs-missing') files.pop();
              for (const file of files) { const img = document.createElement('img'); img.src = URL.createObjectURL(file); img.alt = file.name; img.width = 60; img.height = 80; img.className = 'preview'; document.querySelector(rich ? '.format-img' : '.image-list').append(img); }
              document.querySelector('#state').innerText = ${JSON.stringify(kind)} === 'xhs-failed' ? '上传失败' : ${JSON.stringify(kind)} === 'xhs-challenge' ? '请完成安全验证' : '上传成功';
            }; }
            const input = document.querySelector('input[type=file]'); if (input) attach(input);
            if (['xhs-hydration', 'xhs-ghost-hydration'].includes(${JSON.stringify(kind)})) setTimeout(() => { const input = document.createElement('input'); input.type = 'file'; input.accept = '.jpg,.jpeg,.png,.webp'; input.multiple = true; document.body.append(input); attach(input); }, 120);
            const tab = document.querySelector('#tab');
            if (tab) tab.onclick = () => { const input = document.createElement('input'); input.type = 'file'; input.accept = 'image/*'; input.multiple = true; document.body.append(input); attach(input); };
            if (${JSON.stringify(kind)} === 'xhs-topic-loss') editor.oninput = () => { editor.innerText = editor.innerText.replace('#原样保留', ''); };
          </script>`;
        return route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<!doctype html><meta charset="utf-8">' + body
          + '<script>document.querySelectorAll("form").forEach(form => form.onsubmit = e => { e.preventDefault(); document.body.dataset.submitted = "1"; });</script>' });
      });
      function wrap(page: import('playwright-core').Page) {
        page.setDefaultTimeout(1000);
        return {
          async cdp(method: string, params?: Record<string, unknown>) {
            if (method === 'Target.getTargetInfo') return { targetInfo: { browserContextId: 'offline' } };
            assert.equal(method,'Browser.setPermission');
            assert.equal(params?.setting,'denied');
            assert.equal(JSON.stringify(params?.permission),'{"name":"geolocation"}');
            denied.push(String(params?.origin));
          },
          async press(selector: string, key: string) { assert.equal(key, 'Control+End'); await page.press(selector, key); }, snapshot: () => page.content(), evaluate: page.evaluate.bind(page), fill: page.fill.bind(page), focus: page.focus.bind(page), keyboard: page.keyboard,
          waitForFunction: (fn: () => boolean, arg: unknown) => page.waitForFunction(fn, arg, { timeout: 650 }),
          async goto(url: string) {
            await page.goto(url);
            if (url.includes('xiaohongshu') && kind === 'xhs-replaced') writeFileSync(images[4], 'changed');
            if (url.includes('xiaohongshu') && kind === 'xhs-redirect') await page.evaluate(() => history.replaceState(null, '', '/unknown'));
          },
          async click(selector: string) {
            const [css, index] = selector.split(' >> nth=');
            const element = page.locator(css).nth(Number(index));
            const label = (await element.textContent())?.trim();
            assert(['#添加话题', ...xhsLabels, ...dyLabels, '上传图文'].includes(label || ''), '不得点击发布或任意控件：' + label);
            clicks.push(selector);
            await element.click();
          },
          async setInputFiles(selector: string, paths: string[]) {
            if (paths[0] === video) { uploads++; assert.deepEqual([...paths], [video]); }
            else { notes++; assert.deepEqual([...paths], images); }
            await page.setInputFiles(selector, [...paths]);
          },
        };
      }
      const dy = await context.newPage();
      let xhs: import('playwright-core').Page | undefined;
      try {
        await runInNewContext('(async () => {' + script + '})()', {
          createTaskSpace: () => ({ page: () => wrap(dy), async newPage() { opened++; xhs = await context.newPage(); return wrap(xhs); }, handOff() { handoffs++; } }),
          console: { log(line: string) { replies.push(line); } },
        }, { importModuleDynamically: constants.USE_MAIN_CONTEXT_DEFAULT_LOADER });
        assert.equal(replies.length, expected.douyin === 'filled' ? 2 : 1);
        const interrupted = kind === 'xhs-interruption';
        const stdout = (interrupted ? replies.slice(0, 1) : replies).join('\n');
        const result = readEgoReceipt(PREPUBLISH_MARKER, { code: interrupted ? 1 : 0, stdout, stderr: '' });
        assert.deepEqual(result, expected, kind);
        if (interrupted) {
          assert.throws(() => readEgoReceipt(PREPUBLISH_MARKER, { code: 1, stdout: '', stderr: '' }));
          assert.throws(() => readEgoReceipt(PREPUBLISH_MARKER, { code: 0, stdout: stdout + '\n' + stdout, stderr: '' }));
        }
        assert.equal(handoffs, 1, kind);
        assert.deepEqual(denied, ['https://creator.douyin.com', ...(opened ? ['https://creator.xiaohongshu.com'] : [])]);
        if (kind === 'dy-ambiguous' || kind === 'dy-missing') assert.equal(clicks.length, 1, '话题未唯一匹配时只能点添加话题');
        if (delivery || kind === 'dy-rich') {
          assert.deepEqual(await dy.locator('[data-mention]').allTextContents(), dyLabels.map(tag => ' #' + tag + ' '));
          assert.equal(clicks.length, 2 * dyLabels.length + (delivery ? xhsLabels.length : 0));
        }
        assert.equal(uploads, kind === 'dy-login' ? 0 : 1, kind);
        assert(notes <= 1 && opened <= 1, kind);
        for (const page of context.pages()) assert.equal(await page.locator('body').getAttribute('data-submitted'), null, '不得发布：' + kind);
        if (expected.douyin !== 'filled') assert.equal(opened, 0, '交还人工后不得继续：' + kind);
        if (expected.xiaohongshu === 'filled') {
          assert(xhs);
          assert.equal(await xhs.locator('input[placeholder*="标题"]').inputValue(), material.xiaohongshu.title);
          if (delivery || kind === 'xhs-rich') {
            assert.deepEqual(await xhs.locator('.ProseMirror a').allTextContents(), xhsLabels.map(tag => tag + '[话题]#'));
            assert.equal(clicks.length, xhsLabels.length + (delivery ? 2 * dyLabels.length : 0));
          }
          assert.deepEqual(await xhs.locator('.image-list img, .format-img img').evaluateAll(imgs => imgs.map(img => img.getAttribute('alt'))), [...LIFE_NOTE_FILES]);
          await xhs.screenshot({ path: join(artifact, kind + '-xhs.png') });
          await dy.screenshot({ path: join(artifact, kind + '-douyin.png') });
        }
      } finally { await context.close(); }
    }
  } finally { await browser.close(); }
  const report = { command: ['node tests/workbench/prepublish.e2e.ts', ...requested].join(' '), root, cases, fixture: 'offline-only', artifact };
  writeFileSync(join(artifact, 'report.json'), JSON.stringify(report, null, 2));
  console.log('PASS', report);
} finally { rmSync(scratch, { recursive: true, force: true }); }
