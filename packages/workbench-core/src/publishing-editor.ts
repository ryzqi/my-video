// 同一轮内拒绝无关定位请求。只在正文编辑器中输入，精确选择同名话题并核对平台生成的标签。
export function editorFlow(site: 'douyin' | 'xiaohongshu') {
  return String.raw`const isDouyin = ${site === 'douyin'};
const origin = '${site === 'douyin' ? 'https://creator.douyin.com' : 'https://creator.xiaohongshu.com'}';
const choice = isDouyin ? '[class*="tag-hash-view-name"]' : '.items .item .name';
const chip = isDouyin ? '[data-mention="#"]' : 'a[contenteditable="false"]';
const native = isDouyin ? '.editor-kit-container' : '.ProseMirror';
const split = draft.caption.lastIndexOf('\n');
const body = draft.caption.slice(0, split);
const topics = draft.caption.slice(split + 1).split(' ');
const fields = { origin, selectors, chip, native, isDouyin };
async function openForm(url) {
  const { targetInfo } = await page.cdp('Target.getTargetInfo');
  await page.cdp('Browser.setPermission', { permission: { name: 'geolocation' }, setting: 'denied', origin, browserContextId: targetInfo.browserContextId });
  await page.goto(url);
}
function editorState({fields, text, tags, focused, mode}) {
  const {origin, selectors, chip, native, isDouyin} = fields;
  const editor = document.querySelector(selectors.caption);
  if (location.origin !== origin || !editor || (focused && document.activeElement !== editor)) return false;
  if (mode === 'native') return editor.matches(native);
  const norm = s => s.replace(/[\u200b\ufeff]/g,'').replace(/\s+/g,' ').trim();
  const value = s => norm(isDouyin ? s : s.replaceAll('[话题]#',''));
  const actual = [...editor.querySelectorAll(chip)].map(e => value(e.innerText));
  return value(editor.innerText) === norm(text) && actual.length === tags.length && tags.every((tag,i) => actual[i] === tag);
}
function matchChoice({selector, word, wait}) {
  const matches = [...document.querySelectorAll(selector)].map((el,index) => ({el,index}))
    .filter(({el}) => el.innerText.trim() === word && el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden');
  return wait ? matches.length > 0 : matches.length === 1 ? matches[0].index : -1;
}
async function choose(selector, word) {
  const arg = {selector, word};
  await page.waitForFunction(matchChoice, {...arg,wait:true}, {timeout:5000});
  await page.snapshot();
  const index = await page.evaluate(matchChoice,arg);
  if (index < 0 || await page.evaluate(() => !!document.querySelector('dialog[open], [role="dialog"], iframe[src*="captcha"]'))) throw new Error('无法确认同名话题');
  await page.click(selector + ' >> nth=' + index);
}
async function writeCaption() {
  if (!await page.evaluate(editorState, {fields, mode:'native'})) {
    await page.keyboard.insertText(draft.caption);
    return true;
  }
  if (split < 1 || !topics.every(tag => /^#[^#\s]+$/.test(tag))) return false;
  await page.keyboard.insertText(body);
  const tags = [];
  const verify = async () => page.waitForFunction(editorState, {fields, text:[body,...tags].join(' '),tags,focused:true}, {timeout:4000});
  await verify();
  for (const tag of topics) {
    if (isDouyin) await choose('[class*="toolbar-button"]','#添加话题');
    else {
      await page.press(selectors.caption, 'Control+End');
      await page.keyboard.insertText(' #');
    }
    if (!await page.evaluate(selector => {
      const el = document.querySelector(selector);
      return document.activeElement === el && el.innerText.replace(/[\u200b\ufeff]/g,'').trimEnd().endsWith('#');
    }, selectors.caption)) return false;
    await page.keyboard.insertText(tag.slice(1));
    await choose(choice, isDouyin ? tag.slice(1) : tag);
    tags.push(tag);
    await verify();
  }
  return true;
}`;
}
