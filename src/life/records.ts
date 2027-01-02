export const contentKey = (id:string, platform:string) => `${id}:${platform}`;

// 每个检查独立执行。任一失败就拒绝整批，绝不把部分解析的结果交给后续制作。
export function parseAll<T, R>(values: readonly T[], parse: (value: T, index: number) => R): R[] {
  const output: R[] = [];
  const errors: Error[] = [];
  for (const [index, value] of values.entries()) {
    try { output.push(parse(value, index)); }
    catch (error) {
      if (!(error instanceof Error)) throw error;
      errors.push(error);
    }
  }
  if (errors.length === 1) throw errors[0];
  if (errors.length) throw new AggregateError(errors, errors.map(e => e.message).join('\n'));
  return output;
}

export function parseGroups<T extends Record<string, () => unknown>>(groups: T): { [K in keyof T]: ReturnType<T[K]> };
export function parseGroups(groups: Record<string, () => unknown>) {
  return Object.fromEntries(parseAll(Object.entries(groups), ([key, read]) => [key, read()]));
}

/** Strict boundary for local operator records. */
export function checkFields(raw: unknown, path: string, required: readonly string[], optional: readonly string[] = []) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`${path} 必须是 JSON 对象`);
  for (const key of Object.keys(raw)) {
    if (!required.includes(key) && !optional.includes(key)) throw new Error(`${path}.${key} 未知字段`);
  }
  for (const key of required) if (!Object.hasOwn(raw,key)) throw new Error(`${path}.${key} 缺少字段`);
  return raw as Record<string,unknown>;
}

export function choice<T extends string>(value: unknown, choices: readonly T[], field: string): T {
  const match = choices.find(item => item === value);
  if (!match) throw new Error(`${field} 仅支持 ${choices.join('、')}`);
  return match;
}

export function line(value: unknown, field: string, max = 240) {
  if (typeof value !== 'string' || !value.trim() || value !== value.trim() || value.length > max || /[\x00-\x1f\x7f]/u.test(value)) {
    throw new Error(`${field} 需要 1–${max} 个字符的单行文本`);
  }
  return value;
}

export function rows(value:unknown, field:string): unknown[] {
  if (!Array.isArray(value)) throw new Error(`${field} 需要数组`);
  return value;
}

export function uniqueKey(seen:Set<string>, key:string, field:string) {
  if (seen.has(key)) throw new Error(`${field} 重复记录 ${key}`);
  seen.add(key);
}

export function plainMarkdown(value:string) {
  return value.replace(/[\\`*_{}\[\]()<>|!#]/gu,'\\$&');
}
