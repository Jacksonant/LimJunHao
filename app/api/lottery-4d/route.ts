import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { FOUR_D_BIG_PAYOUT, getFourDConfig } from '@/lib/lotteryConfig';
import { cachedAnalysis } from '@/lib/lotteryCache';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL || '',
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || ''
);

interface Draw4D {
  id: number;
  draw_date: string;
  draw_no: string | null;
  first_prize: string;
  second_prize: string;
  third_prize: string;
  special: string[];
  consolation: string[];
}

type Tier = keyof typeof FOUR_D_BIG_PAYOUT;

const PRIZE_COUNT = 23; // 3 top + 10 special + 10 consolation
const WARMUP = 100;

async function fetchAll(operator: string): Promise<Draw4D[]> {
  const all: Draw4D[] = [];
  const pageSize = 1000;
  let lastDate: string | null = null;

  while (true) {
    let q = supabase
      .from('results_4d')
      .select('id,draw_date,draw_no,first_prize,second_prize,third_prize,special,consolation')
      .eq('operator', operator)
      .order('draw_date', { ascending: true })
      .limit(pageSize);
    if (lastDate) q = q.gt('draw_date', lastDate); // one row per operator per date

    const { data, error } = await q;
    if (error) throw new Error(error.message);
    if (!data?.length) break;

    all.push(...(data as Draw4D[]));
    lastDate = data[data.length - 1].draw_date;
    if (data.length < pageSize) break;
  }
  return all;
}

const tierOf = (draw: Draw4D, n: string): Tier | null => {
  if (draw.first_prize === n) return 'first';
  if (draw.second_prize === n) return 'second';
  if (draw.third_prize === n) return 'third';
  if (draw.special.includes(n)) return 'special';
  if (draw.consolation.includes(n)) return 'consolation';
  return null;
};

const numbersOf = (d: Draw4D) => [d.first_prize, d.second_prize, d.third_prize, ...d.special, ...d.consolation];

const pad4 = (i: number) => String(i).padStart(4, '0');

const mulberry32 = (seed: number) => () => {
  let t = (seed += 0x6d2b79f5);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

type StrategySummary = {
  name: string;
  description: string;
  bets: number;
  hits: number;
  hitRate: number;
  cost: number;
  winnings: number;
  net: number;
  byTier: Record<Tier, number>;
};

const emptySummary = (name: string, description: string): StrategySummary => ({
  name,
  description,
  bets: 0,
  hits: 0,
  hitRate: 0,
  cost: 0,
  winnings: 0,
  net: 0,
  byTier: { first: 0, second: 0, third: 0, special: 0, consolation: 0 },
});

/**
 * Walk-forward: before each draw, pick one number using only earlier draws,
 * place a RM1 Big bet, then score it against that draw.
 */
function backtest(draws: Draw4D[]) {
  const counts = new Uint32Array(10000);
  let hottest = 0;

  // Numbers linked in the order they were last drawn (never drawn first, ties
  // by number), so the most overdue one is always the head. 10000 = sentinel.
  const END = 10000;
  const next = Uint16Array.from({ length: END + 1 }, (_, n) => (n === END ? 0 : n + 1));
  const prev = Uint16Array.from({ length: END + 1 }, (_, n) => (n === 0 ? END : n - 1));
  const moveToEnd = (n: number) => {
    next[prev[n]] = next[n];
    prev[next[n]] = prev[n];
    const tail = prev[END];
    next[tail] = n;
    prev[n] = tail;
    next[n] = END;
    prev[END] = n;
  };

  const hot = emptySummary('Hot', 'Most-drawn number so far');
  const overdue = emptySummary('Overdue', 'Number absent the longest so far');
  const random = emptySummary('Random', 'Seeded random number (control)');
  const rand = mulberry32(20261130);
  const recent: { draw_date: string; hot: string; overdue: string; random: string; hotTier: Tier | null; overdueTier: Tier | null; randomTier: Tier | null }[] = [];

  const score = (s: StrategySummary, draw: Draw4D, n: string) => {
    const tier = tierOf(draw, n);
    s.bets += 1;
    s.cost += 1;
    if (tier) {
      s.hits += 1;
      s.byTier[tier] += 1;
      s.winnings += FOUR_D_BIG_PAYOUT[tier];
    }
    return tier;
  };

  for (let i = 0; i < draws.length; i++) {
    const draw = draws[i];

    if (i >= WARMUP) {
      const picks = { hot: pad4(hottest), overdue: pad4(next[END]), random: pad4(Math.floor(rand() * 10000)) };
      const hotTier = score(hot, draw, picks.hot);
      const overdueTier = score(overdue, draw, picks.overdue);
      const randomTier = score(random, draw, picks.random);
      recent.push({ draw_date: draw.draw_date, ...picks, hotTier, overdueTier, randomTier });
    }

    const drawn = new Set<number>();
    for (const s of numbersOf(draw)) {
      const n = Number(s);
      if (!Number.isInteger(n) || n < 0 || n > 9999) continue;
      counts[n] += 1;
      drawn.add(n);
      if (counts[n] > counts[hottest]) hottest = n;
    }
    for (const n of [...drawn].sort((a, b) => a - b)) moveToEnd(n);
  }

  for (const s of [hot, overdue, random]) {
    s.hitRate = s.bets ? (s.hits / s.bets) * 100 : 0;
    s.net = s.winnings - s.cost;
  }

  return {
    strategies: [hot, overdue, random],
    // Chance one fixed number wins any prize in a draw (23 of 10,000, ignoring repeats).
    baselineHitRate: (PRIZE_COUNT / 10000) * 100,
    // Expected return per RM1 Big bet if numbers are uniform.
    expectedReturnPerRM:
      (FOUR_D_BIG_PAYOUT.first + FOUR_D_BIG_PAYOUT.second + FOUR_D_BIG_PAYOUT.third +
        10 * FOUR_D_BIG_PAYOUT.special + 10 * FOUR_D_BIG_PAYOUT.consolation) / 10000,
    warmup: WARMUP,
    recent: recent.slice(-10).reverse(),
  };
}

/** Every draw in which this number won something, newest first. */
async function lookupNumber(operator: string, number: string) {
  const [total, won] = await Promise.all([
    supabase.from('results_4d').select('id', { count: 'exact', head: true }).eq('operator', operator),
    supabase
      .from('results_4d')
      .select('id,draw_date,draw_no,first_prize,second_prize,third_prize,special,consolation')
      .eq('operator', operator)
      .or(
        `first_prize.eq.${number},second_prize.eq.${number},third_prize.eq.${number},` +
          `special.cs.{${number}},consolation.cs.{${number}}`
      )
      .order('draw_date', { ascending: false }),
  ]);
  const error = total.error ?? won.error;
  if (error) throw new Error(error.message);

  return {
    number,
    totalDraws: total.count ?? 0,
    hits: ((won.data ?? []) as Draw4D[]).map((d) => ({
      draw_date: d.draw_date,
      draw_no: d.draw_no,
      tier: tierOf(d, number),
    })),
  };
}

async function analyse(operator: string, name: string) {
  const draws = await fetchAll(operator);

  const counts = new Map<string, number>();
  const digitByPosition = Array.from({ length: 4 }, () => new Array(10).fill(0));
  const firstPrizeDigits = Array.from({ length: 4 }, () => new Array(10).fill(0));

  for (const d of draws) {
    for (const n of numbersOf(d)) {
      if (!/^\d{4}$/.test(n)) continue;
      counts.set(n, (counts.get(n) || 0) + 1);
      for (let p = 0; p < 4; p++) digitByPosition[p][Number(n[p])] += 1;
    }
    if (/^\d{4}$/.test(d.first_prize)) {
      for (let p = 0; p < 4; p++) firstPrizeDigits[p][Number(d.first_prize[p])] += 1;
    }
  }

  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));

  return {
    game: name,
    totalDraws: draws.length,
    firstDate: draws[0]?.draw_date ?? null,
    lastDate: draws.at(-1)?.draw_date ?? null,
    latest: draws.slice(-20).reverse(),
    topNumbers: ranked.slice(0, 20).map(([number, count]) => ({ number, count })),
    expectedCountPerNumber: (draws.length * PRIZE_COUNT) / 10000,
    neverDrawn: 10000 - counts.size,
    digitByPosition,
    firstPrizeDigits,
    backtest: draws.length > WARMUP ? backtest(draws) : null,
  };
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const config = getFourDConfig(searchParams.get('type') || '');
  if (!config) return NextResponse.json({ error: 'Unknown 4D game' }, { status: 400 });

  try {
    const number = searchParams.get('number');
    if (number !== null) {
      if (!/^\d{4}$/.test(number)) return NextResponse.json({ error: 'Enter 4 digits' }, { status: 400 });
      return NextResponse.json(await lookupNumber(config.operator, number));
    }

    const { id, tableName, operator, name } = config;
    return NextResponse.json(
      await cachedAnalysis(supabase, { gameId: id, tableName, operator }, () => analyse(operator, name))
    );
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to load 4D data';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
