'use client';

import React, { useEffect, useRef, useState } from 'react';
import type { FourDConfig } from '@/lib/lotteryConfig';
import { errorMessage, fetchJson } from '../lib/fetch-json';
import LoadError from './LoadError';

type Tier = 'first' | 'second' | 'third' | 'special' | 'consolation';

interface Draw4D {
  draw_date: string;
  draw_no: string | null;
  first_prize: string;
  second_prize: string;
  third_prize: string;
  special: string[];
  consolation: string[];
}

interface Strategy {
  name: string;
  description: string;
  bets: number;
  hits: number;
  hitRate: number;
  cost: number;
  winnings: number;
  net: number;
  byTier: Record<Tier, number>;
}

interface FourDData {
  totalDraws: number;
  firstDate: string | null;
  lastDate: string | null;
  latest: Draw4D[];
  topNumbers: { number: string; count: number }[];
  expectedCountPerNumber: number;
  neverDrawn: number;
  digitByPosition: number[][];
  firstPrizeDigits: number[][];
  backtest: {
    strategies: Strategy[];
    baselineHitRate: number;
    expectedReturnPerRM: number;
    warmup: number;
    recent: {
      draw_date: string;
      hot: string;
      overdue: string;
      random: string;
      hotTier: Tier | null;
      overdueTier: Tier | null;
      randomTier: Tier | null;
    }[];
  } | null;
}

interface LookupResult {
  number: string;
  totalDraws: number;
  hits: { draw_date: string; draw_no: string | null; tier: Tier }[];
}

const TIER_LABEL: Record<Tier, string> = {
  first: '1st',
  second: '2nd',
  third: '3rd',
  special: 'Special',
  consolation: 'Consolation',
};

const card: React.CSSProperties = { backgroundColor: '#1f2937', borderRadius: '12px', padding: '24px', marginBottom: '24px' };
const tile: React.CSSProperties = { backgroundColor: '#374151', borderRadius: '8px', padding: '16px' };
const h2: React.CSSProperties = { fontSize: '24px', fontWeight: 'bold', color: '#fff', marginBottom: '16px' };
const muted: React.CSSProperties = { color: '#9ca3af', fontSize: '14px' };
const th: React.CSSProperties = { padding: '10px 12px', textAlign: 'left', color: '#9ca3af', fontWeight: 600 };
const td: React.CSSProperties = { padding: '10px 12px', color: '#d1d5db' };
const mono: React.CSSProperties = { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', letterSpacing: '0.05em' };

const rm = (n: number) => `${n < 0 ? '-' : ''}RM${Math.abs(n).toLocaleString()}`;

function NumberChip({ value, strong }: { value: string; strong?: boolean }) {
  return (
    <span
      style={{
        ...mono,
        display: 'inline-block',
        padding: '4px 8px',
        borderRadius: '6px',
        backgroundColor: strong ? '#3b82f6' : '#111827',
        color: '#fff',
        fontSize: '13px',
        fontWeight: strong ? 'bold' : 'normal',
      }}
    >
      {value}
    </span>
  );
}

function PickCell({ value, tier }: { value: string; tier: Tier | null }) {
  return (
    <span style={{ ...mono, color: tier ? '#10b981' : '#d1d5db', fontWeight: tier ? 'bold' : 'normal' }}>
      {value}
      {tier ? ` · ${TIER_LABEL[tier]}` : ''}
    </span>
  );
}

function DigitHeatmap({ title, rows }: { title: string; rows: number[][] }) {
  const max = Math.max(1, ...rows.flat());
  const min = Math.min(...rows.flat());
  return (
    <div style={tile}>
      <div style={{ ...muted, marginBottom: '12px' }}>{title}</div>
      <div style={{ overflowX: 'auto' }}>
        <table style={{ borderCollapse: 'separate', borderSpacing: '4px', width: '100%' }}>
          <thead>
            <tr>
              <th style={{ ...muted, fontSize: '12px', textAlign: 'left' }}>Position</th>
              {Array.from({ length: 10 }, (_, d) => (
                <th key={d} style={{ ...muted, fontSize: '12px' }}>{d}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, p) => (
              <tr key={p}>
                <td style={{ ...muted, fontSize: '12px' }}>Digit {p + 1}</td>
                {row.map((count, d) => {
                  const t = max === min ? 0.5 : (count - min) / (max - min);
                  return (
                    <td
                      key={d}
                      title={`${count.toLocaleString()} times`}
                      style={{
                        textAlign: 'center',
                        padding: '6px 2px',
                        borderRadius: '4px',
                        fontSize: '11px',
                        color: '#fff',
                        backgroundColor: `rgba(59, 130, 246, ${0.15 + t * 0.75})`,
                      }}
                    >
                      {count.toLocaleString()}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default function FourDView({ config }: { config: FourDConfig }) {
  const [data, setData] = useState<FourDData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [lookup, setLookup] = useState<LookupResult | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [lookupLoading, setLookupLoading] = useState(false);

  const [attempt, setAttempt] = useState(0);
  const lookupRef = useRef<AbortController | null>(null);

  // The page keys this component by game, so state never carries over to
  // another tab; aborting stops requests that are still running.
  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    setError(null);

    fetchJson<FourDData>(`/api/lottery-4d?type=${config.id}`, controller.signal)
      .then((json) => {
        if (!controller.signal.aborted) setData(json);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        console.error(err);
        setError(errorMessage(err));
      });

    return () => {
      controller.abort();
      lookupRef.current?.abort();
    };
  }, [config.id, attempt]);

  const runLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\d{4}$/.test(query)) {
      setLookupError('Enter exactly 4 digits');
      setLookup(null);
      return;
    }
    lookupRef.current?.abort();
    const controller = new AbortController();
    lookupRef.current = controller;
    setLookupLoading(true);
    setLookupError(null);
    try {
      const json = await fetchJson<LookupResult>(
        `/api/lottery-4d?type=${config.id}&number=${query}`,
        controller.signal
      );
      if (controller.signal.aborted) return;
      setLookup(json);
    } catch (err) {
      if (controller.signal.aborted) return;
      console.error(err);
      setLookup(null);
      setLookupError(`Lookup failed. ${errorMessage(err)}`);
    }
    setLookupLoading(false);
  };

  if (error) {
    return (
      <LoadError
        title={`Could not load ${config.name} results`}
        message={error}
        onRetry={() => setAttempt((n) => n + 1)}
      />
    );
  }
  if (!data) return <div style={{ color: '#9ca3af', textAlign: 'center', padding: '40px' }}>Loading {config.name} results…</div>;
  if (data.totalDraws === 0) {
    return <div style={{ ...card, ...muted }}>No {config.name} draws stored yet.</div>;
  }

  const latest = data.latest[0];
  const bt = data.backtest;

  return (
    <>
      {/* Latest draw */}
      <div className="ma-card" style={card}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: '8px', marginBottom: '16px' }}>
          <h2 style={{ ...h2, marginBottom: 0 }}>Latest Draw</h2>
          <span style={muted}>
            {latest.draw_date}
            {latest.draw_no ? ` · #${latest.draw_no}` : ''}
          </span>
        </div>
        <div className="ma-prizes" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '12px', marginBottom: '16px' }}>
          {(['first_prize', 'second_prize', 'third_prize'] as const).map((key, i) => (
            <div key={key} style={{ ...tile, textAlign: 'center' }}>
              <div style={muted}>{['1st Prize', '2nd Prize', '3rd Prize'][i]}</div>
              <div style={{ ...mono, color: '#fff', fontSize: '32px', fontWeight: 'bold', marginTop: '4px' }}>{latest[key]}</div>
            </div>
          ))}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 260px), 1fr))', gap: '12px' }}>
          {(['special', 'consolation'] as const).map((key) => (
            <div key={key} style={tile}>
              <div style={{ ...muted, marginBottom: '8px' }}>{key === 'special' ? 'Special' : 'Consolation'}</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                {latest[key].map((n, i) => (
                  <NumberChip key={i} value={n} />
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Backtest */}
      {bt && (
        <div className="ma-card" style={card}>
          <h2 style={h2}>Strategy Backtest (RM1 Big bet per draw)</h2>
          <div style={{ ...muted, marginBottom: '16px' }}>
            Walk-forward over {data.totalDraws - bt.warmup} draws (first {bt.warmup} used as warm-up). A fixed number wins
            something {bt.baselineHitRate.toFixed(2)}% of the time by chance, and returns about RM
            {bt.expectedReturnPerRM.toFixed(2)} per RM1.
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '12px', marginBottom: '16px' }}>
            {bt.strategies.map((s) => (
              <div key={s.name} style={tile}>
                <div style={{ color: '#fff', fontWeight: 'bold', fontSize: '16px' }}>{s.name}</div>
                <div style={{ ...muted, fontSize: '12px', marginBottom: '10px' }}>{s.description}</div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px', fontSize: '14px' }}>
                  <span style={muted}>Hit rate</span>
                  <span style={{ color: '#fff', textAlign: 'right' }}>{s.hitRate.toFixed(2)}%</span>
                  <span style={muted}>Hits</span>
                  <span style={{ color: '#fff', textAlign: 'right' }}>{s.hits.toLocaleString()} / {s.bets.toLocaleString()}</span>
                  <span style={muted}>Cost</span>
                  <span style={{ color: '#fff', textAlign: 'right' }}>{rm(s.cost)}</span>
                  <span style={muted}>Winnings</span>
                  <span style={{ color: '#10b981', textAlign: 'right' }}>{rm(s.winnings)}</span>
                  <span style={muted}>Net</span>
                  <span style={{ color: s.net >= 0 ? '#10b981' : '#ef4444', textAlign: 'right', fontWeight: 'bold' }}>{rm(s.net)}</span>
                </div>
                <div style={{ ...muted, fontSize: '12px', marginTop: '10px' }}>
                  {(Object.keys(TIER_LABEL) as Tier[])
                    .filter((t) => s.byTier[t] > 0)
                    .map((t) => `${TIER_LABEL[t]} ×${s.byTier[t]}`)
                    .join(' · ') || 'No prizes'}
                </div>
              </div>
            ))}
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table className="ma-stack" style={{ width: '100%', borderCollapse: 'collapse', fontSize: '14px' }}>
              <thead>
                <tr style={{ borderBottom: '2px solid #374151' }}>
                  <th style={th}>Date</th>
                  <th style={th}>Hot pick</th>
                  <th style={th}>Overdue pick</th>
                  <th style={th}>Random pick</th>
                </tr>
              </thead>
              <tbody>
                {bt.recent.map((r) => (
                  <tr key={r.draw_date} style={{ borderBottom: '1px solid #374151' }}>
                    <td className="ma-stack-head" style={td}>{r.draw_date}</td>
                    <td data-label="Hot" style={td}><PickCell value={r.hot} tier={r.hotTier} /></td>
                    <td data-label="Overdue" style={td}><PickCell value={r.overdue} tier={r.overdueTier} /></td>
                    <td data-label="Random" style={td}><PickCell value={r.random} tier={r.randomTier} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Number lookup */}
      <div className="ma-card" style={card}>
        <h2 style={h2}>Check a Number</h2>
        <form onSubmit={runLookup} style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '12px' }}>
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value.replace(/\D/g, '').slice(0, 4))}
            inputMode="numeric"
            placeholder="e.g. 1234"
            aria-label="4-digit number"
            style={{
              ...mono,
              width: '140px',
              backgroundColor: '#111827',
              border: '1px solid #4b5563',
              borderRadius: '6px',
              color: '#fff',
              padding: '8px 12px',
              fontSize: '16px',
            }}
          />
          <button
            type="submit"
            disabled={lookupLoading}
            style={{ padding: '8px 16px', backgroundColor: '#3b82f6', color: '#fff', border: 'none', borderRadius: '6px', cursor: 'pointer', fontSize: '14px' }}
          >
            {lookupLoading ? 'Checking…' : 'Check'}
          </button>
        </form>
        {lookupError && <div style={{ color: '#ef4444', fontSize: '14px' }}>{lookupError}</div>}
        {lookup && (
          <>
            <div style={{ ...muted, marginBottom: '8px' }}>
              <span style={{ ...mono, color: '#fff' }}>{lookup.number}</span> won {lookup.hits.length} time
              {lookup.hits.length === 1 ? '' : 's'} in {lookup.totalDraws.toLocaleString()} draws (about{' '}
              {data.expectedCountPerNumber.toFixed(1)} expected by chance).
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', maxHeight: '200px', overflowY: 'auto' }}>
              {lookup.hits.map((h) => (
                <span key={h.draw_date} style={{ ...tile, padding: '6px 10px', fontSize: '13px', color: '#d1d5db' }}>
                  {h.draw_date} · <span style={{ color: '#10b981' }}>{TIER_LABEL[h.tier]}</span>
                </span>
              ))}
            </div>
          </>
        )}
      </div>

      {/* Frequency */}
      <div className="ma-card" style={card}>
        <h2 style={h2}>Most Drawn Numbers</h2>
        <div style={{ ...muted, marginBottom: '12px' }}>
          Any prize, {data.firstDate} to {data.lastDate}. Each number is expected about{' '}
          {data.expectedCountPerNumber.toFixed(1)} times; {data.neverDrawn.toLocaleString()} of 10,000 never drawn.
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(96px, 1fr))', gap: '8px' }}>
          {data.topNumbers.map((t) => (
            <div key={t.number} style={{ ...tile, padding: '10px', textAlign: 'center' }}>
              <div style={{ ...mono, color: '#fff', fontSize: '20px', fontWeight: 'bold' }}>{t.number}</div>
              <div style={{ ...muted, fontSize: '12px' }}>{t.count}×</div>
            </div>
          ))}
        </div>
      </div>

      <div className="ma-card" style={{ ...card, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 320px), 1fr))', gap: '16px' }}>
        <DigitHeatmap title="Digit frequency by position (all 23 prizes)" rows={data.digitByPosition} />
        <DigitHeatmap title="Digit frequency by position (1st prize only)" rows={data.firstPrizeDigits} />
      </div>

      {/* Recent draws */}
      <div className="ma-card" style={card}>
        <h2 style={h2}>Recent Draws</h2>
        <div style={{ overflowX: 'auto' }}>
          <table className="ma-stack" style={{ width: '100%', borderCollapse: 'collapse', fontSize: '14px' }}>
            <thead>
              <tr style={{ borderBottom: '2px solid #374151' }}>
                <th style={th}>Date</th>
                <th style={th}>1st</th>
                <th style={th}>2nd</th>
                <th style={th}>3rd</th>
                <th style={th}>Special</th>
              </tr>
            </thead>
            <tbody>
              {data.latest.map((d) => (
                <tr key={d.draw_date} style={{ borderBottom: '1px solid #374151' }}>
                  <td className="ma-stack-head" style={td}>{d.draw_date}</td>
                  <td data-label="1st" style={{ ...td, ...mono, color: '#fff', fontWeight: 'bold' }}>{d.first_prize}</td>
                  <td data-label="2nd" style={{ ...td, ...mono }}>{d.second_prize}</td>
                  <td data-label="3rd" style={{ ...td, ...mono }}>{d.third_prize}</td>
                  <td data-label="Special" className="ma-stack-wide" style={{ ...td, ...mono, fontSize: '12px', color: '#9ca3af' }}>{d.special.join(' ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
