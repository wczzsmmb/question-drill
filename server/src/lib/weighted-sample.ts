/**
 * 加权随机抽样（Efraimidis–Spirakis）：给每行算一个 u^(1/weight) 的键，
 * 取键最大的 k 行。权重越大越容易被抽中，且同一批里不会重复。
 *
 * 用随机数的幂而不是排序后按权重取整，是为了「不放回」抽样时每张牌的概率
 * 仍然正比于权重：抽 33 题里的第 2 题不会因为第 1 题被抽走而整体偏移。
 */
export function sampleByWeight<T extends { id: number; weight: number }>(
  rows: T[],
  count: number,
  random: () => number = Math.random,
): number[] {
  if (count <= 0 || rows.length === 0) return [];
  if (count >= rows.length) return rows.map((row) => row.id);
  const keyed = rows.map((row) => {
    const weight = row.weight > 0 ? row.weight : Number.EPSILON;
    // random() 可能返回 0，取一个极小值兜底，避免 0^(1/w) 恒为 0
    const u = Math.min(Math.max(random(), Number.EPSILON), 1);
    return { id: row.id, key: Math.pow(u, 1 / weight) };
  });
  keyed.sort((a, b) => b.key - a.key);
  return keyed.slice(0, count).map((row) => row.id);
}
