export type LotteryId =
  | 'supreme-toto-6-58'
  | 'power-toto-6-55'
  | 'star-toto-6-50'
  | 'magnum-life'
  | 'sportstoto-4d'
  | 'magnum-4d'
  | 'damacai-4d';

export type FourDOperator = 'sportstoto' | 'magnum' | 'damacai';

interface BaseConfig {
  id: LotteryId;
  name: string;
  tableName: string;
  sessionCostRM: number;
}

/** Pick-N-from-range games (Toto 6/xx, Magnum Life). */
export interface LottoConfig extends BaseConfig {
  kind: 'lotto';
  range: number;
  picks: number;
  /** Bonus balls drawn after the main numbers (0 = none). */
  bonusCount: number;
  /** Fixed prize by match count (jackpot tiers are left out). */
  payoutByMatch: Partial<Record<number, number>>;
  /** Fixed prize by match count when the ticket also holds a bonus ball. */
  bonusPayoutByMatch?: Partial<Record<number, number>>;
  /** Match counts that win a jackpot (shown as "Jackpot", amount excluded from totals). */
  jackpotMatches: number[];
  /** Match + bonus counts that win a jackpot. */
  jackpotBonusMatches?: number[];
}

/** 4D games: 23 four-digit numbers per draw; a ticket is one number, Big bet. */
export interface FourDConfig extends BaseConfig {
  kind: '4d';
  operator: FourDOperator;
}

export type LotteryConfig = LottoConfig | FourDConfig;

// Prize tables: 4dlatest.org prize-structure pages (copies of the operators' tables), Nov 2026.
export const LOTTERY_CONFIGS: LotteryConfig[] = [
  {
    kind: 'lotto',
    id: 'supreme-toto-6-58',
    name: 'Supreme Toto 6/58',
    tableName: 'supreme_toto_6_58',
    range: 58,
    picks: 6,
    bonusCount: 0,
    sessionCostRM: 2,
    payoutByMatch: { 3: 8, 4: 80, 5: 6888 },
    jackpotMatches: [6],
  },
  {
    kind: 'lotto',
    id: 'power-toto-6-55',
    name: 'Power Toto 6/55',
    tableName: 'power_toto_6_55',
    range: 55,
    picks: 6,
    bonusCount: 0,
    sessionCostRM: 1,
    payoutByMatch: { 3: 3, 4: 40, 5: 3300 },
    jackpotMatches: [6],
  },
  {
    kind: 'lotto',
    id: 'star-toto-6-50',
    name: 'Star Toto 6/50',
    tableName: 'star_toto_6_50',
    range: 50,
    picks: 6,
    bonusCount: 1,
    sessionCostRM: 1,
    payoutByMatch: { 3: 8, 4: 28, 5: 2008 },
    bonusPayoutByMatch: { 3: 18, 4: 788 },
    // 6 = Jackpot 1, 5 + bonus = Jackpot 2
    jackpotMatches: [6],
    jackpotBonusMatches: [5],
  },
  {
    kind: 'lotto',
    id: 'magnum-life',
    name: 'Magnum Life',
    tableName: 'magnum_life',
    range: 36,
    picks: 8,
    bonusCount: 2,
    sessionCostRM: 4,
    payoutByMatch: { 5: 10, 6: 100, 7: 6000 },
    bonusPayoutByMatch: { 4: 5, 5: 30, 6: 600, 7: 100000 },
    // 8 = RM1,000/day for 20 years (7 + bonus = RM1,000/day for 100 days is counted as RM100,000)
    jackpotMatches: [8],
  },
  {
    kind: '4d',
    id: 'sportstoto-4d',
    name: 'Sports Toto 4D',
    tableName: 'results_4d',
    operator: 'sportstoto',
    sessionCostRM: 1,
  },
  {
    kind: '4d',
    id: 'magnum-4d',
    name: 'Magnum 4D',
    tableName: 'results_4d',
    operator: 'magnum',
    sessionCostRM: 1,
  },
  {
    kind: '4d',
    id: 'damacai-4d',
    name: 'Da Ma Cai 1+3D',
    tableName: 'results_4d',
    operator: 'damacai',
    sessionCostRM: 1,
  },
];

/** RM1 Big bet payouts, the same at all three 4D operators. */
export const FOUR_D_BIG_PAYOUT = {
  first: 2500,
  second: 1000,
  third: 500,
  special: 180,
  consolation: 60,
} as const;

export const DEFAULT_LOTTERY_ID: LotteryId = LOTTERY_CONFIGS[0].id;

const LOTTERY_CONFIG_MAP = Object.fromEntries(LOTTERY_CONFIGS.map((c) => [c.id, c])) as Record<
  LotteryId,
  LotteryConfig
>;

export const getLotteryConfig = (type?: string): LotteryConfig =>
  LOTTERY_CONFIG_MAP[(type || DEFAULT_LOTTERY_ID) as LotteryId] ?? LOTTERY_CONFIG_MAP[DEFAULT_LOTTERY_ID];

export const getLottoConfig = (type?: string): LottoConfig => {
  const config = getLotteryConfig(type);
  return config.kind === 'lotto' ? config : (LOTTERY_CONFIG_MAP[DEFAULT_LOTTERY_ID] as LottoConfig);
};

export const getFourDConfig = (type?: string): FourDConfig | null => {
  const config = getLotteryConfig(type);
  return config.kind === '4d' ? config : null;
};
