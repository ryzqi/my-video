/** scan 与 capture 共用的 HTML 正文和 Markdown 提取。 */

import { JSDOM } from 'jsdom';
import { Readability } from '@mozilla/readability';
import TurndownService from 'turndown';
import { gfm } from 'turndown-plugin-gfm';

const turndown = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced' });
turndown.use(gfm);

export interface ReadablePage {
  title: string;
  text: string;
  markdown: string;
}

export const extractReadable = (html: string, url: string): ReadablePage => {
  const dom = new JSDOM(html, { url });
  const doc = dom.window.document;
  // 应用首页不一定是文章；回退前移除不应当进入正文的脚本和样式。
  for (const element of doc.querySelectorAll('script, style, template, noscript')) element.remove();
  const rawText = (doc.body?.textContent ?? '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  // Readability 会改写 DOM，所以用第二个文档实例解析，先取原文再解析正文。
  const article = new Readability(new JSDOM(html, { url }).window.document, { charThreshold: 200 }).parse();
  const articleText = article?.textContent?.trim() ?? '';
  const useArticle = articleText.length >= 200 || rawText.length < 200;
  const html2 = (useArticle && article ? article.content : doc.body?.innerHTML) ?? html;
  const text = (useArticle && article ? articleText : rawText).replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  return { title: doc.title || article?.title || url, text, markdown: turndown.turndown(html2) };
};
