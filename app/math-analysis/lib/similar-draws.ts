export interface SimilarDraws<T> {
  draw: T;
  sorted1: number[];
  similarDraws: T[];
}

const MIN_MATCHES = 4;

/**
 * Every draw that shares 4+ numbers with another draw, in input order, with
 * the matching draws (also in input order). `exactPosition` compares the
 * sorted draws index by index. Looks matches up by number instead of
 * comparing every pair of draws.
 */
export function findSimilarDraws<T extends { numbers: number[] }>(data: T[], exactPosition: boolean): SimilarDraws<T>[] {
  const sorted = data.map((d) => [...d.numbers].sort((a, b) => a - b));

  // Key (number, plus position in exact mode) -> indexes of draws holding it.
  const index = new Map<number, number[]>();
  const keyOf = (n: number, pos: number) => (exactPosition ? pos * 1000 + n : n);
  sorted.forEach((nums, i) => {
    nums.forEach((n, pos) => {
      if (!exactPosition && pos > 0 && nums[pos - 1] === n) return; // list each draw once per number
      const key = keyOf(n, pos);
      const list = index.get(key);
      if (list) list.push(i);
      else index.set(key, [i]);
    });
  });

  const counts = new Uint8Array(data.length);
  const out: SimilarDraws<T>[] = [];

  for (let i = 0; i < data.length; i++) {
    const touched: number[] = [];
    const nums = sorted[i];
    for (let pos = 0; pos < nums.length; pos++) {
      for (const j of index.get(keyOf(nums[pos], pos)) ?? []) {
        if (j === i) continue;
        if (counts[j]++ === 0) touched.push(j);
      }
    }
    const hits: number[] = [];
    for (const j of touched) {
      if (counts[j] >= MIN_MATCHES) hits.push(j);
      counts[j] = 0;
    }
    if (hits.length) {
      hits.sort((a, b) => a - b);
      out.push({ draw: data[i], sorted1: nums, similarDraws: hits.map((j) => data[j]) });
    }
  }
  return out;
}
