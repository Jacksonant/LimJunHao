import type { SupabaseClient } from '@supabase/supabase-js';

// Bump when the analysis or backtest output changes, so saved results from the
// old code are ignored.
const ALGORITHM_VERSION = 'v1';

type Source = {
  gameId: string;
  tableName: string;
  operator?: string; // 4D games share one table
};

/** Identifies the stored draws: any new, removed or re-added draw changes it. */
async function currentFingerprint(db: SupabaseClient, source: Source): Promise<string> {
  let q = db.from(source.tableName).select('id,draw_date', { count: 'exact' });
  if (source.operator) q = q.eq('operator', source.operator);
  const { data, count, error } = await q
    .order('draw_date', { ascending: false })
    .order('id', { ascending: false })
    .limit(1);
  if (error) throw new Error(error.message);
  const latest = data?.[0];
  return [ALGORITHM_VERSION, count ?? 0, latest?.draw_date ?? '-', latest?.id ?? '-'].join(':');
}

/**
 * Returns the saved result when it matches the stored draws, otherwise runs
 * `compute`. Saving is done by the lottery-scraper edge function, which holds
 * the service-role key; this app only has the read-only anon key.
 */
export async function cachedAnalysis<T extends object>(
  db: SupabaseClient,
  source: Source,
  compute: () => Promise<T>
): Promise<T & { cache: { hit: boolean; fingerprint: string } }> {
  const [fingerprint, saved] = await Promise.all([
    currentFingerprint(db, source),
    db.from('lottery_analysis_cache').select('fingerprint,payload').eq('game_id', source.gameId).maybeSingle(),
  ]);

  // A cache read problem must never break the page: fall through to compute.
  if (saved.error) console.warn('lottery_analysis_cache:', saved.error.message);
  if (saved.data?.fingerprint === fingerprint) {
    return { ...(saved.data.payload as T), cache: { hit: true, fingerprint } };
  }

  // The fingerprint was read before the draws, so a draw added in between makes
  // the saved copy look outdated rather than wrongly current.
  return { ...(await compute()), cache: { hit: false, fingerprint } };
}
