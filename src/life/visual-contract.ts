export const LIFE_BRAND = '普通人的 AI 实操实验室';

/** One editorial and renderer registry; additions must have both cover art and an explain focus. */
export const LIFE_LAYOUTS = ['moment', 'compare', 'explain', 'steps', 'resolve', 'canvas'] as const;
export const LIFE_PROPS = ['phone', 'screen', 'document', 'photo', 'chat', 'receipt', 'clock', 'calendar', 'bag', 'book'] as const;

/** Concrete example content, rendered inside the subject rather than below an icon. */
export interface LifePanel {
  title: string; lines: string[]; focus?: number; image_sha256?: string; before_sha256?: string;
  /** Optional reading order for successive sentences. A still always shows the final focus. */
  focus_path?: number[];
}
export const layoutUnits = (text: string): number => Array.from(text).reduce((sum, char) =>
  sum + (/^[MW@%mw]$/u.test(char) ? 1 : /^[\x20-\x7e]$/u.test(char) ? .75 : 1), 0);

export function parseLifePanels(raw: unknown, layout: typeof LIFE_LAYOUTS[number]): LifePanel[] {
  const count = layout === 'compare' ? 2 : 1;
  const width = layout === 'compare' || layout === 'steps' ? 8 : 16;
  const fail = (reason: string): never => { throw new Error(`visual.panels：${reason}`); };
  if (!Array.isArray(raw) || raw.length !== count) return fail(`${layout} 需要 ${count} 个内容面板`);
  const text = (value: unknown, field: string, limit: number): string => {
    if (typeof value !== 'string' || !value.trim() || value !== value.trim()
      || /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(value)) return fail(`${field} 需非空单行文字`);
    if (layoutUnits(value) > limit) return fail(`${field} 超过 ${limit} 个显示单位；缩短内容，不缩字号`);
    return value;
  };
  const panels = raw.map((value: unknown, i): LifePanel => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return fail(`[${i}] 必须是对象`);
    const row = value as Record<string, unknown>;
    if (Object.keys(row).some(key => !['title', 'lines', 'focus', 'focus_path', 'image_sha256', 'before_sha256'].includes(key))) return fail(`[${i}] 含未知字段`);
    if (!Array.isArray(row.lines) || row.lines.length < 1 || row.lines.length > 3) return fail(`[${i}].lines 需要 1–3 行`);
    const title = text(row.title, `[${i}].title`, width);
    const lines = row.lines.map((line, j) => text(line, `[${i}].lines[${j}]`, width));
    if (row.focus !== undefined && (!Number.isInteger(row.focus) || Number(row.focus) < 0 || Number(row.focus) >= lines.length)) {
      return fail(`[${i}].focus 必须是从 0 开始的有效行号`);
    }
    const path = row.focus_path;
    if (path !== undefined && (layout !== 'explain' || !Array.isArray(path)
      || path.length < 2 || path.length > lines.length || path.at(-1) !== row.focus
      || new Set(path).size !== path.length
      || Array.from(path).some(index => !Number.isInteger(index) || index < 0 || index >= lines.length)
      || path.some((index, j) => j > 0 && Math.abs(index - path[j-1]) !== 1))) {
      return fail(`[${i}].focus_path 仅用于 explain；填 2–3 个相邻且不重复的有效行号，末项须等于 focus`);
    }
    if (row.image_sha256 !== undefined && (typeof row.image_sha256 !== 'string' || !/^[a-f0-9]{64}$/u.test(row.image_sha256))) {
      return fail(`[${i}].image_sha256 必须是 64 位小写 SHA-256，不能填路径或 URL`);
    }
    if (row.before_sha256 !== undefined && (typeof row.before_sha256 !== 'string' || !/^[a-f0-9]{64}$/u.test(row.before_sha256)
        || !row.image_sha256 || row.before_sha256 === row.image_sha256)) {
      return fail(`[${i}].before_sha256 需要有效哈希和不同的 image_sha256 终图`);
    }
    return {title, lines, ...(typeof row.before_sha256 === 'string' ? {before_sha256: row.before_sha256} : {}), ...(typeof row.image_sha256 === 'string' ? {image_sha256: row.image_sha256} : {}),
      ...(row.focus === undefined ? {} : {focus: Number(row.focus)}), ...(path ? {focus_path: [...path]} : {})};
  });
  if (layout === 'compare' && panels.some(p => p.image_sha256) && !panels.every(p => p.image_sha256)) {
    return fail('图片对照须两侧都有裁片，不能用一张图与空白作比较');
  }
  return panels;
}

/** Same view box on both sides, independent of title, line length, and file format. */
export function proofViewport(layout: typeof LIFE_LAYOUTS[number], rowCount: number, poster = false) {
  if (poster) return layout === 'compare' ? {width: 364, height: 448} : {width: 744, height: 528};
  return { width: (layout === 'compare' || layout === 'steps' ? 344 : 728) - 48,
    height: rowCount === 3 ? 144 : rowCount === 2 ? 178 : 204 };
}
