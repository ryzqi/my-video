export function localDay(date = new Date()): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return [date.getFullYear(), two(date.getMonth() + 1), two(date.getDate())].join('-');
}
