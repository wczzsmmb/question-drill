import { describe, expect, it } from 'vitest';
import { sampleByWeight } from '../src/lib/weighted-sample.js';

/** 固定随机序列，方便断言抽样结果 */
function sequence(values: number[]) {
  let index = 0;
  return () => values[index++ % values.length];
}

describe('加权抽样', () => {
  it('要的比池子多就全给，顺序不变', () => {
    expect(sampleByWeight([{ id: 1, weight: 1 }, { id: 2, weight: 5 }], 5)).toEqual([1, 2]);
  });

  it('要 0 个返回空', () => {
    expect(sampleByWeight([{ id: 1, weight: 1 }], 0)).toEqual([]);
  });

  it('随机数相同的情况下，权重大的一定排在前面', () => {
    const rows = [
      { id: 1, weight: 1 },
      { id: 2, weight: 10 },
      { id: 3, weight: 3 },
    ];
    expect(sampleByWeight(rows, 2, sequence([0.5]))).toEqual([2, 3]);
  });

  it('权重悬殊时高频题几乎必出', () => {
    const rows = [
      { id: 1, weight: 1000 },
      ...Array.from({ length: 20 }, (_, index) => ({ id: index + 2, weight: 1 })),
    ];
    let hit = 0;
    for (let run = 0; run < 50; run += 1) {
      if (sampleByWeight(rows, 1).includes(1)) hit += 1;
    }
    // 期望命中率 ≈ 1000/1020，允许随机波动
    expect(hit).toBeGreaterThan(35);
  });

  it('权重相同的行命中次数大致均匀', () => {
    const rows = Array.from({ length: 5 }, (_, index) => ({ id: index + 1, weight: 1 }));
    const counts = new Map<number, number>();
    for (let run = 0; run < 4000; run += 1) {
      const [id] = sampleByWeight(rows, 1);
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    for (const count of counts.values()) {
      expect(count).toBeGreaterThan(600);
      expect(count).toBeLessThan(1000);
    }
  });

  it('不放回：同一批里不会重复', () => {
    const rows = Array.from({ length: 30 }, (_, index) => ({ id: index + 1, weight: index + 1 }));
    const picked = sampleByWeight(rows, 12);
    expect(picked).toHaveLength(12);
    expect(new Set(picked).size).toBe(12);
  });
});
