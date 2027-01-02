/**
 * 本地声明：只补出本项目实际用到的 API 表面。
 * 不引入 @types/* 包，避免为一个转换器增加依赖；用到的字段必须显式写在这里，
 * 这样升级 jsdom / turndown 大版本时类型检查会提醒我们重新核对。
 */

declare module 'jsdom' {
  export interface JsdomOptions {
    url?: string;
    contentType?: string;
    pretendToBeVisual?: boolean;
  }
  export class JSDOM {
    constructor(html?: string, options?: JsdomOptions);
    readonly window: { document: Document; close(): void };
  }
}

declare module 'turndown' {
  export interface TurndownOptions {
    headingStyle?: 'setext' | 'atx';
    hr?: string;
    bulletListMarker?: '-' | '+' | '*';
    codeBlockStyle?: 'indented' | 'fenced';
    emDelimiter?: '_' | '*';
    strongDelimiter?: '__' | '**';
    linkStyle?: 'inlined' | 'referenced';
    keepReplacement?: (content: string, node: Node) => string;
  }
  export default class TurndownService {
    constructor(options?: TurndownOptions);
    use(plugin: unknown): TurndownService;
    addRule(key: string, rule: Record<string, unknown>): TurndownService;
    turndown(input: string | Node): string;
  }
}

declare module 'turndown-plugin-gfm' {
  export const gfm: unknown;
  export const tables: unknown;
  export const strikethrough: unknown;
  export const taskListItems: unknown;
}
