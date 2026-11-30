// Scrapes Malaysian lottery results into Supabase.
//   Toto-style games (6/58, 6/55, 6/50, Magnum Life) from lotto-8.com list pages.
//   4D (Sports Toto, Magnum, Da Ma Cai) from 4dmoon.com day pages.
//
// POST body (all optional):
//   { "games": ["star-toto-6-50", "4d"], "startPage": 1, "pages": 2, "days": 7, "date": "2026-11-29" }
//   games    default: every game
//   pages    lotto-8 pages per game (about 20 draws each); raise it to backfill
//   days     how many days back to check for 4D; `date` checks one day only
//   refresh  save fresh analysis for the /math-analysis page afterwards (default true)
//
// Only callers holding the service-role key may run it.

import { createClient, SupabaseClient } from 'npm:@supabase/supabase-js@2';

type LottoGame = {
  id: string;
  table: string;
  slug: string; // lotto-8 page suffix
  range: number;
  picks: number;
  bonusCount: number;
};

const LOTTO_GAMES: LottoGame[] = [
  { id: 'supreme-toto-6-58', table: 'supreme_toto_6_58', slug: 'TOTO58', range: 58, picks: 6, bonusCount: 0 },
  { id: 'power-toto-6-55', table: 'power_toto_6_55', slug: 'TOTO55', range: 55, picks: 6, bonusCount: 0 },
  { id: 'star-toto-6-50', table: 'star_toto_6_50', slug: 'TOTO50', range: 50, picks: 6, bonusCount: 1 },
  { id: 'magnum-life', table: 'magnum_life', slug: 'ML8', range: 36, picks: 8, bonusCount: 2 },
];

const DEFAULT_GAMES = ['supreme-toto-6-58', 'power-toto-6-55', 'star-toto-6-50', 'magnum-life', '4d'];

const FOUR_D_OPERATORS = [
  { operator: 'magnum', logo: 'logo_magnum.gif' },
  { operator: 'sportstoto', logo: 'logo_toto4d.gif' },
  { operator: 'damacai', logo: 'logo_damacai.gif' }, // first Da Ma Cai block is 1+3D
] as const;

const UA = 'Mozilla/5.0 (compatible; LotteryScraper/1.0)';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const stripTags = (s: string) =>
  s.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();

async function fetchText(url: string, timeoutMs = 15000): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: controller.signal });
    if (!res.ok) {
      console.warn(`GET ${url} -> HTTP ${res.status}`);
      return null;
    }
    return await res.text();
  } catch (err) {
    console.warn(`GET ${url} failed`, err);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// ---------- lotto-8 (toto-style games) ----------

// "29/11 26(SUN)" -> "2026-11-29"
function parseLotto8Date(text: string): string | null {
  const m = text.match(/(\d{1,2})\/(\d{1,2})\s*(\d{2})/);
  if (!m) return null;
  const [, d, mo, yy] = m;
  return `20${yy}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`;
}

function parseLotto8Page(html: string, game: LottoGame, page: number) {
  const table = html.match(/id="ltotable"[\s\S]*?<\/table>/i)?.[0];
  if (!table) return [];

  const rows = table.match(/<tr[\s\S]*?<\/tr>/gi) ?? [];
  const out = [];

  for (let i = 1; i < rows.length; i++) {
    const cells = (rows[i].match(/<td[\s\S]*?<\/td>/gi) ?? []).map(stripTags);
    if (cells.length < 2) continue;

    const drawDate = parseLotto8Date(cells[0]);
    const numbers = (cells[1].match(/\d+/g) ?? []).map(Number);
    const bonus = game.bonusCount > 0 ? (cells[2]?.match(/\d+/g) ?? []).map(Number) : [];

    const valid =
      drawDate &&
      numbers.length === game.picks &&
      new Set(numbers).size === game.picks &&
      numbers.every((n) => n >= 1 && n <= game.range) &&
      bonus.length === game.bonusCount;
    if (!valid) continue;

    out.push({
      draw_date: drawDate,
      numbers,
      special: game.table === 'supreme_toto_6_58' ? null : bonus[0] ?? null,
      ...(game.table === 'supreme_toto_6_58' ? {} : { bonus: bonus.length ? bonus : null }),
      source_page: page,
      source_row: i,
      raw_text: cells.join(' | '),
    });
  }
  return out;
}

async function scrapeLottoGame(db: SupabaseClient, game: LottoGame, startPage: number, pages: number) {
  const rows = [];
  for (let page = startPage; page < startPage + pages; page++) {
    const html = await fetchText(
      `https://www.lotto-8.com/malaysia/listlto${game.slug}.asp?indexpage=${page}&orderby=new`
    );
    const parsed = html ? parseLotto8Page(html, game, page) : [];
    if (!parsed.length) break; // past the last page, or the site failed
    rows.push(...parsed);
    await sleep(800);
  }

  if (!rows.length) return { game: game.id, parsed: 0, inserted: 0 };

  const { data, error } = await db
    .from(game.table)
    .upsert(rows, { onConflict: 'draw_date,numbers', ignoreDuplicates: true })
    .select('id');
  if (error) throw new Error(`${game.table}: ${error.message}`);

  return { game: game.id, parsed: rows.length, inserted: data?.length ?? 0 };
}

// ---------- 4dmoon (4D) ----------

const MONTHS: Record<string, string> = {
  Jan: '01', Feb: '02', Mar: '03', Apr: '04', May: '05', Jun: '06',
  Jul: '07', Aug: '08', Sep: '09', Oct: '10', Nov: '11', Dec: '12',
};

function parse4dBlock(block: string) {
  const header = stripTags(block.match(/class="rdd"[^>]*>([\s\S]*?)<\/span>/i)?.[1] ?? '');
  const dm = header.match(/(\d{1,2})-([A-Za-z]{3})-(\d{4})/);
  if (!dm || !MONTHS[dm[2]]) return null;
  const drawDate = `${dm[3]}-${MONTHS[dm[2]]}-${dm[1].padStart(2, '0')}`;
  const drawNo = header.match(/#\s*([\w/-]+)/)?.[1] ?? null;

  const cellValues = (html: string, cls: string) =>
    [...html.matchAll(new RegExp(`class="${cls}"[^>]*>([\\s\\S]*?)<\\/td>`, 'gi'))]
      .map((m) => stripTags(m[1]))
      .filter((v) => /^\d{4}$/.test(v));

  const top = cellValues(block, 'rtn').slice(0, 3);
  const specialStart = block.search(/class="rpl"[^>]*>\s*Special\s*</i);
  const consolStart = block.search(/class="rpl"[^>]*>\s*Consolation\s*</i);
  if (top.length < 3 || specialStart < 0 || consolStart < 0) return null;

  const special = cellValues(block.slice(specialStart, consolStart), 'rbn').slice(0, 10);
  const consolation = cellValues(block.slice(consolStart), 'rbn').slice(0, 10);
  if (special.length < 10 || consolation.length < 10) return null;

  return {
    draw_date: drawDate,
    draw_no: drawNo,
    first_prize: top[0],
    second_prize: top[1],
    third_prize: top[2],
    special,
    consolation,
  };
}

function parse4dPage(html: string, date: string) {
  const starts = [...html.matchAll(/<div class="mbx"/g)].map((m) => m.index ?? 0);
  const blocks = starts.map((s, i) => html.slice(s, starts[i + 1] ?? html.length));
  const rows = [];

  for (const { operator, logo } of FOUR_D_OPERATORS) {
    const block = blocks.find((b) => b.includes(logo));
    const parsed = block ? parse4dBlock(block) : null;
    // A page for a non-draw day can show another day's results; keep only exact dates.
    if (parsed && parsed.draw_date === date) rows.push({ operator, ...parsed, source: '4dmoon' });
  }
  return rows;
}

async function scrape4d(db: SupabaseClient, dates: string[]) {
  const rows = [];
  for (const date of dates) {
    const html = await fetchText(`https://www.4dmoon.com/past-results/${date}`);
    if (html) rows.push(...parse4dPage(html, date));
    await sleep(500);
  }

  if (!rows.length) return { game: '4d', datesChecked: dates.length, parsed: 0, inserted: 0 };

  const { data, error } = await db
    .from('results_4d')
    .upsert(rows, { onConflict: 'operator,draw_date', ignoreDuplicates: true })
    .select('id');
  if (error) throw new Error(`results_4d: ${error.message}`);

  return { game: '4d', datesChecked: dates.length, parsed: rows.length, inserted: data?.length ?? 0 };
}

// Dates in Malaysia time (UTC+8), newest first.
function recentDates(days: number): string[] {
  const now = Date.now() + 8 * 3600 * 1000;
  return Array.from({ length: days }, (_, i) =>
    new Date(now - i * 86400 * 1000).toISOString().slice(0, 10)
  );
}

// ---------- saved analysis ----------

// The website does the calculation (too heavy for an edge function's CPU
// limit); this function stores it, because only it holds the service-role key.
const SITE = 'https://limjunhao.com';
const ANALYSIS_URLS: Record<string, string> = {
  'supreme-toto-6-58': '/api/lottery-analysis?type=supreme-toto-6-58',
  'power-toto-6-55': '/api/lottery-analysis?type=power-toto-6-55',
  'star-toto-6-50': '/api/lottery-analysis?type=star-toto-6-50',
  'magnum-life': '/api/lottery-analysis?type=magnum-life',
  'sportstoto-4d': '/api/lottery-4d?type=sportstoto-4d',
  'magnum-4d': '/api/lottery-4d?type=magnum-4d',
  'damacai-4d': '/api/lottery-4d?type=damacai-4d',
};

async function refreshAnalysis(db: SupabaseClient, gameId: string) {
  try {
    const text = await fetchText(SITE + ANALYSIS_URLS[gameId], 70000);
    if (!text) return { game: gameId, error: 'analysis request failed' };

    const { cache, ...payload } = JSON.parse(text);
    if (!cache?.fingerprint) return { game: gameId, error: 'unexpected analysis response' };
    if (cache.hit) return { game: gameId, saved: false }; // already up to date

    const { error } = await db.from('lottery_analysis_cache').upsert({
      game_id: gameId,
      fingerprint: cache.fingerprint,
      payload,
      computed_at: new Date().toISOString(),
    });
    if (error) return { game: gameId, error: error.message };
    return { game: gameId, saved: true };
  } catch (err) {
    return { game: gameId, error: err instanceof Error ? err.message : String(err) };
  }
}

// ---------- handler ----------

// The gateway verifies the JWT signature (verify_jwt = true), so its role claim can be trusted.
function isServiceRole(token: string, serviceKey: string): boolean {
  if (token && token === serviceKey) return true;
  try {
    const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    return payload?.role === 'service_role';
  } catch {
    return false;
  }
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'Only POST allowed' }, 405);

  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!serviceKey || !isServiceRole(token, serviceKey)) return json({ error: 'Unauthorized' }, 401);

  const body = await req.json().catch(() => ({}));
  const games: string[] = Array.isArray(body.games) && body.games.length ? body.games : DEFAULT_GAMES;
  const startPage = Math.max(1, Number(body.startPage ?? 1));
  const pages = Math.min(200, Math.max(1, Number(body.pages ?? 2)));
  const days = Math.min(60, Math.max(1, Number(body.days ?? 7)));
  const dates =
    typeof body.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.date) ? [body.date] : recentDates(days);

  const db = createClient(Deno.env.get('SUPABASE_URL') ?? '', serviceKey, {
    auth: { persistSession: false },
  });

  const results = [];
  for (const id of games) {
    try {
      if (id === '4d') {
        results.push(await scrape4d(db, dates));
        continue;
      }
      const game = LOTTO_GAMES.find((g) => g.id === id);
      if (!game) {
        results.push({ game: id, error: 'unknown game' });
        continue;
      }
      results.push(await scrapeLottoGame(db, game, startPage, pages));
    } catch (err) {
      console.error(err);
      results.push({ game: id, error: err instanceof Error ? err.message : String(err) });
    }
  }

  const analysis =
    body.refresh === false
      ? []
      : await Promise.all(Object.keys(ANALYSIS_URLS).map((id) => refreshAnalysis(db, id)));

  return json({ results, analysis });
});
