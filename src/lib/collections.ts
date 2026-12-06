/**
 * 单趟收集与判定工具。
 *
 * `items.filter(keep).map(project)` 会遍历两趟，而且要看第二行才知道结果是什么形状。
 * `pick(items, keep, project)` 一趟完成，意图写在同一个调用里。
 * 这在大数组上是真的更快，在小数组上至少也更好读、更难写错。
 */

export const pick = <T, R>(items: readonly T[], keep: (item: T) => boolean, project: (item: T) => R): R[] =>
  items.flatMap((item) => (keep(item) ? [project(item)] : []));

/**
 * 字符串比较器：按代码单元顺序，不依赖 locale。
 *
 * 哈希要跨机器一致，排序就不能受 ICU/locale 影响；默认的 .sort() 顺序是对的，
 * 但读代码的人看不出“这里依赖默认顺序”，所以显式写出来并复用。
 */
export const byCodeUnit = (a: string, b: string): number => {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
};
