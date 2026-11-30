'use client';

import React, { useState, useEffect, useRef, useMemo } from 'react';
import { CountUp } from 'countup.js';
import Cursor from '../components/Cursor';
import { DEFAULT_LOTTERY_ID, LOTTERY_CONFIGS, LotteryId, getLotteryConfig } from '@/lib/lotteryConfig';
import {
  calculateSessionSummary,
  filterPredictionsByDateRange,
  getPredictionDateBounds,
  prizeFor,
  sortPredictionsByDrawDateDesc,
} from './lib/prediction-utils';
import FourDView from './components/FourDView';

interface DrawData {
  draw_date: string;
  numbers: number[];
  special: number;
}

interface DrawPrediction {
  draw_date: string;
  actual: number[];
  predicted: number[];
  matches: number;
  accuracy: number;
  method: string;
  bonus?: number[];
  bonusHit?: boolean;
}

/**
 * ✅ FIX: allow optional drawsTested/totalDraws if your API returns them.
 * If your API doesn't return them, this still works.
 */
interface BacktestResult {
  predictions: DrawPrediction[];
  overallAccuracy: number;
  avgMatches: number;
  bestDraw: DrawPrediction;
  worstDraw: DrawPrediction;
  drawsTested?: number;
  totalDraws?: number;
}

interface AnalysisResult {
  frequency: { [key: number]: number };
  hotNumbers: number[];
  coldNumbers: number[];
  evenOddRatio: { even: number; odd: number };
  rangeDistribution: { [key: string]: number };
  consecutivePairs: { [key: string]: number };
  sumAverage: number;
  gapAnalysis: { [key: number]: number[] };
}

interface AnimatedNumberProps {
  start: number;
  end: number;
  decimals?: number;
  duration?: number;
  suffix?: string;
}

const AnimatedNumber: React.FC<AnimatedNumberProps> = ({
  start,
  end,
  decimals = 0,
  duration = 0.8,
  suffix = '',
}) => {
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (ref.current) {
      const countUp = new CountUp(ref.current, end, {
        startVal: start,
        decimalPlaces: decimals,
        duration,
        suffix,
      });
      countUp.start();
    }
  }, [end, start, decimals, duration, suffix]);

  return <span ref={ref}>{start}</span>;
};

export default function AnalysisPage() {
  const [activeTab, setActiveTab] = useState<LotteryId>(DEFAULT_LOTTERY_ID);
  const [data, setData] = useState<DrawData[]>([]);
  const [analysis, setAnalysis] = useState<AnalysisResult | null>(null);
  const [backtestResult, setBacktestResult] = useState<BacktestResult | null>(null);

  // ✅ FIX: separate initial data loading vs analysis loading
  const [loading, setLoading] = useState(true); // loading first page
  const [isAnalyzing, setIsAnalyzing] = useState(false); // running /api/lottery-analysis

  const [showAllResults, setShowAllResults] = useState(false);
  const [exactPositionMatch, setExactPositionMatch] = useState(true);
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const [totalCount, setTotalCount] = useState(0);
  const [isLoadingMore, setIsLoadingMore] = useState(false);

  const prevAnalysisRef = useRef<AnalysisResult | null>(null);
  const prevBacktestRef = useRef<BacktestResult | null>(null);

  // Memoize expensive computations
  const similarDrawsData = useMemo(() => {
    if (!data || data.length === 0) return [];

    return data
      .map((draw, idx) => {
        const sorted1 = [...draw.numbers].sort((a, b) => a - b);
        const similarDraws = data.filter((d, i) => {
          if (i === idx) return false;
          const sorted2 = [...d.numbers].sort((a, b) => a - b);
          if (exactPositionMatch) {
            let posMatches = 0;
            for (let j = 0; j < sorted1.length; j++) {
              if (sorted1[j] === sorted2[j]) posMatches++;
            }
            return posMatches >= 4;
          } else {
            const matches = draw.numbers.filter((n) => d.numbers.includes(n)).length;
            return matches >= 4;
          }
        });

        return similarDraws.length > 0 ? { draw, sorted1, similarDraws } : null;
      })
      .filter(Boolean);
  }, [data, exactPositionMatch]);

  const fetchPage = async (page: number) => {
    const res = await fetch(`/api/lottery?type=${activeTab}&page=${page}`);
    if (!res.ok) throw new Error(`Lottery API error: ${res.status}`);
    return res.json();
  };

  const fetchAnalysis = async () => {
    const res = await fetch('/api/lottery-analysis', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: activeTab }),
    });
    if (!res.ok) throw new Error(`Analysis API error: ${res.status}`);
    return res.json();
  };

  const loadAndAnalyze = async () => {
    // Reset UI state
    setLoading(true);
    setIsAnalyzing(false);
    setIsLoadingMore(false);
    setShowAllResults(false);
    setDateFrom('');
    setDateTo('');

    setData([]);
    setAnalysis(null);
    setBacktestResult(null);

    try {
      // 1) load first page (fast)
      const first = await fetchPage(0);

      setData(first.data || []);
      setTotalCount(first.count || 0);

      // Done loading first page => show UI
      setLoading(false);

      // 2) run analysis/backtest once (server does full DB work)
      setIsAnalyzing(true);
      const analyticsResult = await fetchAnalysis();
      setIsAnalyzing(false);

      if (analyticsResult.error) {
        console.error('Analysis error:', analyticsResult.error);
        return;
      }

      if (analyticsResult.analysis) {
        prevAnalysisRef.current = analyticsResult.analysis;
        setAnalysis(analyticsResult.analysis);
      }

      if (analyticsResult.backtest) {
        prevBacktestRef.current = analyticsResult.backtest;
        setBacktestResult(analyticsResult.backtest);
      }

      // 3) load remaining pages for UI display only (NO more analysis calls)
      if (first.hasMore) {
        loadNextPage(1, first.data || []);
      }
    } catch (err) {
      console.error(err);
      setLoading(false);
      setIsAnalyzing(false);
      setIsLoadingMore(false);
    }
  };

  const loadNextPage = async (page: number, currentData: DrawData[]) => {
    setIsLoadingMore(true);

    try {
      const result = await fetchPage(page);

      if (result.data && result.data.length > 0) {
        const newData = [...currentData, ...result.data];
        setData(newData);

        // ✅ FIX: DO NOT call /api/lottery-analysis again here.
        // It recomputes full DB and will overwrite your backtest numbers with "all rows" results.

        if (result.hasMore) {
          setTimeout(() => loadNextPage(page + 1, newData), 100);
        } else {
          setIsLoadingMore(false);
        }
      } else {
        setIsLoadingMore(false);
      }
    } catch (err) {
      console.error(err);
      setIsLoadingMore(false);
    }
  };

  useEffect(() => {
    if (getLotteryConfig(activeTab).kind === 'lotto') loadAndAnalyze();
  }, [activeTab]);

  // Phones: the tabs are one swipeable row, and it remounts while a game
  // loads. Bring the active tab back into view.
  const activeTabRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const tab = activeTabRef.current;
    const strip = tab?.parentElement;
    if (!tab || !strip) return;
    const t = tab.getBoundingClientRect();
    const s = strip.getBoundingClientRect();
    strip.scrollLeft += t.left + t.width / 2 - (s.left + s.width / 2);
  }, [activeTab, loading]);

  const activeLotteryConfig = getLotteryConfig(activeTab);
  const lottoConfig = activeLotteryConfig.kind === 'lotto' ? activeLotteryConfig : null;
  const picks = lottoConfig?.picks ?? 6;

  if (loading && lottoConfig) {
    return (
      <>
        <Cursor />
        <div
          style={{
            minHeight: '100vh',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: '#111827',
          }}
        >
          <div style={{ color: '#fff', fontSize: '20px' }}>Loading first page...</div>
        </div>
      </>
    );
  }

  // ✅ FIX: reliable draws tested value
  const drawsTested =
    backtestResult?.drawsTested ??
    backtestResult?.predictions?.length ??
    0;
  const sortedPredictionResults = sortPredictionsByDrawDateDesc(backtestResult?.predictions ?? []);
  const predictionDateBounds = getPredictionDateBounds(sortedPredictionResults);
  const filteredPredictionResults = filterPredictionsByDateRange(sortedPredictionResults, dateFrom, dateTo);

  const displayedPredictionResults = showAllResults
    ? filteredPredictionResults
    : filteredPredictionResults.slice(0, 20);

  const sessionSummary = lottoConfig
    ? calculateSessionSummary(filteredPredictionResults, lottoConfig.sessionCostRM, lottoConfig)
    : null;

  return (
    <>
      <Cursor />
      <div className="ma-page" style={{ minHeight: '100vh', backgroundColor: '#111827', padding: '40px 20px' }}>
        <div style={{ maxWidth: '1400px', margin: '0 auto' }}>
          <h1 className="ma-title" style={{ fontSize: '36px', fontWeight: 'bold', color: '#fff', marginBottom: '24px' }}>
            Lottery Analysis & Predictions
            {lottoConfig && isLoadingMore && (
              <span style={{ fontSize: '16px', color: '#3b82f6', marginLeft: '16px' }}>
                Loading more data... ({data.length}/{totalCount})
              </span>
            )}
            {lottoConfig && isAnalyzing && (
              <span style={{ fontSize: '16px', color: '#f59e0b', marginLeft: '16px' }}>
                Analyzing...
              </span>
            )}
          </h1>

          <div className="ma-tabs" style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '32px', borderBottom: '2px solid #374151' }}>
            {LOTTERY_CONFIGS.map((type) => (
              <button
                key={type.id}
                ref={activeTab === type.id ? activeTabRef : undefined}
                onClick={() => setActiveTab(type.id)}
                style={{
                  padding: '12px 20px',
                  borderRadius: '8px 8px 0 0',
                  backgroundColor: activeTab === type.id ? '#3b82f6' : 'transparent',
                  color: '#fff',
                  border: 'none',
                  cursor: 'pointer',
                  fontSize: '16px',
                  fontWeight: activeTab === type.id ? 'bold' : 'normal',
                }}
              >
                {type.name}
              </button>
            ))}
          </div>

          {activeLotteryConfig.kind === '4d' ? (
            <FourDView config={activeLotteryConfig} />
          ) : !sessionSummary ? null : data.length === 0 ? (
            <div style={{ color: '#9ca3af', textAlign: 'center', padding: '40px' }}>Loading data...</div>
          ) : (
            <>
              {/* ✅ FIX: explicit analyzing placeholder */}
              {!backtestResult && (
                <div className="ma-card" style={{ backgroundColor: '#1f2937', borderRadius: '12px', padding: '24px', marginBottom: '24px' }}>
                  <h2 style={{ fontSize: '24px', fontWeight: 'bold', color: '#fff', marginBottom: '16px' }}>
                    Model Performance
                  </h2>
                  <div style={{ color: '#9ca3af', textAlign: 'center', padding: '40px' }}>
                    {isAnalyzing ? 'Analyzing data (full history)...' : 'Waiting for analysis...'}
                  </div>
                </div>
              )}

              {backtestResult && (
                <>
                  <div className="ma-card" style={{ backgroundColor: '#1f2937', borderRadius: '12px', padding: '24px', marginBottom: '24px' }}>
                    <h2 style={{ fontSize: '24px', fontWeight: 'bold', color: '#fff', marginBottom: '16px' }}>
                      Model Performance
                    </h2>

                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '16px' }}>
                      <div style={{ backgroundColor: '#374151', borderRadius: '8px', padding: '16px' }}>
                        <div style={{ color: '#9ca3af', fontSize: '14px' }}>Overall Accuracy</div>
                        <div style={{ color: '#10b981', fontSize: '28px', fontWeight: 'bold' }}>
                          <AnimatedNumber
                            start={prevBacktestRef.current?.overallAccuracy || 0}
                            end={backtestResult.overallAccuracy}
                            decimals={1}
                            duration={0.8}
                            suffix="%"
                          />
                        </div>
                      </div>

                      <div style={{ backgroundColor: '#374151', borderRadius: '8px', padding: '16px' }}>
                        <div style={{ color: '#9ca3af', fontSize: '14px' }}>Avg Matches</div>
                        <div style={{ color: '#fff', fontSize: '28px', fontWeight: 'bold' }}>
                          <AnimatedNumber
                            start={prevBacktestRef.current?.avgMatches || 0}
                            end={backtestResult.avgMatches}
                            decimals={2}
                            duration={0.8}
                          />{' '}
                          / {picks}
                        </div>
                      </div>

                      <div style={{ backgroundColor: '#374151', borderRadius: '8px', padding: '16px' }}>
                        <div style={{ color: '#9ca3af', fontSize: '14px' }}>Draws Tested</div>

                        {/* ✅ FIX #1: drawsTested value is stable and not overwritten by page-load analysis calls */}
                        <div style={{ color: '#fff', fontSize: '28px', fontWeight: 'bold' }}>
                          <AnimatedNumber
                            start={
                              prevBacktestRef.current?.drawsTested ??
                              prevBacktestRef.current?.predictions?.length ??
                              0
                            }
                            end={drawsTested}
                            duration={0.8}
                          />
                        </div>

                        {/* Optional: helpful context */}
                        <div style={{ color: '#9ca3af', fontSize: '12px', marginTop: '6px' }}>
                          Total rows (loaded): {data.length} / {totalCount || data.length}
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="ma-card" style={{ backgroundColor: '#1f2937', borderRadius: '12px', padding: '24px', marginBottom: '24px' }}>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
                      <h2 style={{ fontSize: '24px', fontWeight: 'bold', color: '#fff' }}>
                        Prediction Results ({sessionSummary.totalSessions} filtered / {drawsTested} total)
                      </h2>
                      <div style={{ display: 'flex', gap: '8px' }}>
                        <button
                          onClick={() => {
                            setDateFrom('');
                            setDateTo('');
                          }}
                          style={{
                            padding: '8px 16px',
                            backgroundColor: '#374151',
                            color: '#fff',
                            border: 'none',
                            borderRadius: '6px',
                            cursor: 'pointer',
                            fontSize: '14px',
                          }}
                        >
                          Reset Dates
                        </button>
                        <button
                          onClick={() => setShowAllResults(!showAllResults)}
                          style={{
                            padding: '8px 16px',
                            backgroundColor: '#3b82f6',
                            color: '#fff',
                            border: 'none',
                            borderRadius: '6px',
                            cursor: 'pointer',
                            fontSize: '14px',
                          }}
                        >
                          {showAllResults ? 'Show Less' : 'Show All Results'}
                        </button>
                      </div>
                    </div>

                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
                        gap: '12px',
                        marginBottom: '16px',
                      }}
                    >
                      <div style={{ backgroundColor: '#374151', borderRadius: '8px', padding: '12px' }}>
                        <div style={{ color: '#9ca3af', fontSize: '12px' }}>Date From</div>
                        <input
                          type="date"
                          value={dateFrom}
                          min={predictionDateBounds.min || undefined}
                          max={predictionDateBounds.max || undefined}
                          onChange={(e) => setDateFrom(e.target.value)}
                          style={{
                            width: '100%',
                            marginTop: '6px',
                            backgroundColor: '#111827',
                            border: '1px solid #4b5563',
                            borderRadius: '6px',
                            color: '#fff',
                            padding: '8px',
                          }}
                        />
                      </div>
                      <div style={{ backgroundColor: '#374151', borderRadius: '8px', padding: '12px' }}>
                        <div style={{ color: '#9ca3af', fontSize: '12px' }}>Date To</div>
                        <input
                          type="date"
                          value={dateTo}
                          min={predictionDateBounds.min || undefined}
                          max={predictionDateBounds.max || undefined}
                          onChange={(e) => setDateTo(e.target.value)}
                          style={{
                            width: '100%',
                            marginTop: '6px',
                            backgroundColor: '#111827',
                            border: '1px solid #4b5563',
                            borderRadius: '6px',
                            color: '#fff',
                            padding: '8px',
                          }}
                        />
                      </div>
                      <div style={{ backgroundColor: '#374151', borderRadius: '8px', padding: '12px' }}>
                        <div style={{ color: '#9ca3af', fontSize: '12px' }}>
                          Total Cost (RM{activeLotteryConfig.sessionCostRM}/ticket)
                        </div>
                        <div style={{ color: '#fff', fontSize: '22px', fontWeight: 'bold', marginTop: '6px' }}>
                          RM{sessionSummary.totalCost.toLocaleString()}
                        </div>
                      </div>
                      <div style={{ backgroundColor: '#374151', borderRadius: '8px', padding: '12px' }}>
                        <div style={{ color: '#9ca3af', fontSize: '12px' }}>Total Winnings</div>
                        <div style={{ color: '#10b981', fontSize: '22px', fontWeight: 'bold', marginTop: '6px' }}>
                          RM{sessionSummary.totalWinnings.toLocaleString()}
                        </div>
                      </div>
                      <div style={{ backgroundColor: '#374151', borderRadius: '8px', padding: '12px' }}>
                        <div style={{ color: '#9ca3af', fontSize: '12px' }}>Net (Win - Cost)</div>
                        <div
                          style={{
                            color: sessionSummary.netProfit >= 0 ? '#10b981' : '#ef4444',
                            fontSize: '22px',
                            fontWeight: 'bold',
                            marginTop: '6px',
                          }}
                        >
                          RM{sessionSummary.netProfit.toLocaleString()}
                        </div>
                        <div style={{ color: '#9ca3af', fontSize: '11px', marginTop: '4px' }}>
                          Jackpot hits: {sessionSummary.jackpotWins} (jackpot amount excluded)
                        </div>
                      </div>
                    </div>

                    <div style={{ overflowX: 'auto' }}>
                      <table className="ma-stack" style={{ width: '100%', borderCollapse: 'collapse' }}>
                        <thead>
                          <tr style={{ borderBottom: '2px solid #374151' }}>
                            <th style={{ padding: '12px', textAlign: 'left', color: '#9ca3af' }}>Date</th>
                            <th style={{ padding: '12px', textAlign: 'left', color: '#9ca3af' }}>Predicted</th>
                            <th style={{ padding: '12px', textAlign: 'left', color: '#9ca3af' }}>Actual</th>
                            <th style={{ padding: '12px', textAlign: 'center', color: '#9ca3af' }}>Matches</th>
                            <th style={{ padding: '12px', textAlign: 'center', color: '#9ca3af' }}>Accuracy</th>
                            <th style={{ padding: '12px', textAlign: 'center', color: '#9ca3af' }}>Prize</th>
                          </tr>
                        </thead>
                        <tbody>
                          {displayedPredictionResults.map((pred, idx) => (
                              <tr key={idx} style={{ borderBottom: '1px solid #374151' }}>
                                <td className="ma-stack-head" style={{ padding: '12px', color: '#d1d5db' }}>{pred.draw_date}</td>
                                <td data-label="Predicted" style={{ padding: '12px' }}>
                                  <div className="ma-balls" style={{ display: 'flex', gap: '4px' }}>
                                    {pred.predicted.map((num) => (
                                      <span
                                        key={num}
                                        style={{
                                          width: '28px',
                                          height: '28px',
                                          backgroundColor: pred.actual.includes(num) ? '#10b981' : '#3b82f6',
                                          borderRadius: '50%',
                                          display: 'flex',
                                          alignItems: 'center',
                                          justifyContent: 'center',
                                          color: '#fff',
                                          fontWeight: 'bold',
                                          fontSize: '12px',
                                        }}
                                      >
                                        {num}
                                      </span>
                                    ))}
                                  </div>
                                </td>
                                <td data-label="Actual" style={{ padding: '12px' }}>
                                  <div className="ma-balls" style={{ display: 'flex', gap: '4px' }}>
                                    {pred.actual.map((num) => (
                                      <span
                                        key={num}
                                        style={{
                                          width: '28px',
                                          height: '28px',
                                          backgroundColor: '#6366f1',
                                          borderRadius: '50%',
                                          display: 'flex',
                                          alignItems: 'center',
                                          justifyContent: 'center',
                                          color: '#fff',
                                          fontWeight: 'bold',
                                          fontSize: '12px',
                                        }}
                                      >
                                        {num}
                                      </span>
                                    ))}
                                  </div>
                                </td>
                                <td data-label="Matches" style={{ padding: '12px', textAlign: 'center' }}>
                                  <span
                                    style={{
                                      color: pred.matches >= 3 ? '#10b981' : '#9ca3af',
                                      fontWeight: 'bold',
                                    }}
                                  >
                                    {pred.matches} / {picks}
                                    {pred.bonusHit && (
                                      <span style={{ color: '#fbbf24', fontSize: '12px', marginLeft: '4px' }}>+B</span>
                                    )}
                                  </span>
                                </td>
                                <td data-label="Accuracy" style={{ padding: '12px', textAlign: 'center' }}>
                                  <span
                                    style={{
                                      color:
                                        pred.accuracy >= 50
                                          ? '#10b981'
                                          : pred.accuracy >= 33
                                          ? '#f59e0b'
                                          : '#9ca3af',
                                      fontWeight: 'bold',
                                    }}
                                  >
                                    {pred.accuracy.toFixed(1)}%
                                  </span>
                                </td>
                                <td data-label="Prize" style={{ padding: '12px', textAlign: 'center' }}>
                                  <span
                                    style={{
                                      color: pred.matches >= 3 ? '#10b981' : '#9ca3af',
                                      fontWeight: 'bold',
                                    }}
                                  >
                                    {(() => {
                                      const prize = lottoConfig
                                        ? prizeFor(pred.matches, pred.bonusHit, lottoConfig)
                                        : { jackpot: false, amount: 0 };
                                      return prize.jackpot ? 'Jackpot' : `RM${prize.amount.toLocaleString()}`;
                                    })()}
                                  </span>
                                </td>
                              </tr>
                            )
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </>
              )}

              {/* ✅ your analysis section remains the same below */}
              {analysis && (
                 <>
                  {/* All Even/Odd Draws Section */}
                  <div className="ma-card" style={{ backgroundColor: '#1f2937', borderRadius: '12px', padding: '24px', marginBottom: '24px' }}>
                    <h2 style={{ fontSize: '24px', fontWeight: 'bold', color: '#fff', marginBottom: '16px' }}>Special Patterns</h2>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))', gap: '16px' }}>
                      <div style={{ backgroundColor: '#374151', borderRadius: '8px', padding: '16px' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
                          <h3 style={{ fontSize: '16px', fontWeight: 'bold', color: '#fbbf24' }}>All Even Draws</h3>
                          <span style={{ fontSize: '20px', fontWeight: 'bold', color: '#10b981' }}>
                            {data.filter(d => d.numbers.every(n => n % 2 === 0)).length}
                          </span>
                        </div>
                        <div style={{ maxHeight: '200px', overflowY: 'auto' }}>
                          {data.filter(d => d.numbers.every(n => n % 2 === 0)).length === 0 ? (
                            <div style={{ color: '#9ca3af', fontSize: '14px' }}>No all-even draws found</div>
                          ) : (
                            data.filter(d => d.numbers.every(n => n % 2 === 0)).map((draw, idx) => (
                              <div key={idx} style={{ marginBottom: '8px', padding: '8px', backgroundColor: '#1f2937', borderRadius: '6px' }}>
                                <div style={{ color: '#9ca3af', fontSize: '12px', marginBottom: '4px' }}>{draw.draw_date}</div>
                                <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                                  {draw.numbers.map(num => (
                                    <span key={num} style={{
                                      width: '24px',
                                      height: '24px',
                                      backgroundColor: '#10b981',
                                      borderRadius: '50%',
                                      display: 'flex',
                                      alignItems: 'center',
                                      justifyContent: 'center',
                                      color: '#fff',
                                      fontSize: '11px',
                                      fontWeight: 'bold'
                                    }}>{num}</span>
                                  ))}
                                </div>
                              </div>
                            ))
                          )}
                        </div>
                      </div>
                      <div style={{ backgroundColor: '#374151', borderRadius: '8px', padding: '16px' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
                          <h3 style={{ fontSize: '16px', fontWeight: 'bold', color: '#fbbf24' }}>All Odd Draws</h3>
                          <span style={{ fontSize: '20px', fontWeight: 'bold', color: '#f59e0b' }}>
                            {data.filter(d => d.numbers.every(n => n % 2 !== 0)).length}
                          </span>
                        </div>
                        <div style={{ maxHeight: '200px', overflowY: 'auto' }}>
                          {data.filter(d => d.numbers.every(n => n % 2 !== 0)).length === 0 ? (
                            <div style={{ color: '#9ca3af', fontSize: '14px' }}>No all-odd draws found</div>
                          ) : (
                            data.filter(d => d.numbers.every(n => n % 2 !== 0)).map((draw, idx) => (
                              <div key={idx} style={{ marginBottom: '8px', padding: '8px', backgroundColor: '#1f2937', borderRadius: '6px' }}>
                                <div style={{ color: '#9ca3af', fontSize: '12px', marginBottom: '4px' }}>{draw.draw_date}</div>
                                <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                                  {draw.numbers.map(num => (
                                    <span key={num} style={{
                                      width: '24px',
                                      height: '24px',
                                      backgroundColor: '#f59e0b',
                                      borderRadius: '50%',
                                      display: 'flex',
                                      alignItems: 'center',
                                      justifyContent: 'center',
                                      color: '#fff',
                                      fontSize: '11px',
                                      fontWeight: 'bold'
                                    }}>{num}</span>
                                  ))}
                                </div>
                              </div>
                            ))
                          )}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Similar Draws Section */}
                  <div className="ma-card" style={{ backgroundColor: '#1f2937', borderRadius: '12px', padding: '24px', marginBottom: '24px' }}>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
                      <h2 style={{ fontSize: '24px', fontWeight: 'bold', color: '#fff' }}>Similar Draw Patterns</h2>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <span style={{ color: '#9ca3af', fontSize: '14px' }}>Any Position</span>
                          <label style={{ 
                            position: 'relative', 
                            display: 'inline-block', 
                            width: '48px', 
                            height: '24px',
                            cursor: 'pointer'
                          }}>
                            <input 
                              type="checkbox" 
                              checked={exactPositionMatch}
                              onChange={() => setExactPositionMatch(!exactPositionMatch)}
                              style={{ opacity: 0, width: 0, height: 0 }}
                            />
                            <span style={{
                              position: 'absolute',
                              top: 0,
                              left: 0,
                              right: 0,
                              bottom: 0,
                              backgroundColor: exactPositionMatch ? '#10b981' : '#374151',
                              borderRadius: '24px',
                              transition: 'background-color 0.3s'
                            }}>
                              <span style={{
                                position: 'absolute',
                                content: '',
                                height: '18px',
                                width: '18px',
                                left: exactPositionMatch ? '27px' : '3px',
                                bottom: '3px',
                                backgroundColor: '#fff',
                                borderRadius: '50%',
                                transition: 'left 0.3s'
                              }} />
                            </span>
                          </label>
                          <span style={{ color: '#9ca3af', fontSize: '14px' }}>Exact Position</span>
                        </div>
                        <span style={{ fontSize: '20px', fontWeight: 'bold', color: '#8b5cf6' }}>
                          {similarDrawsData.length}
                        </span>
                      </div>
                    </div>
                    <div style={{ color: '#9ca3af', fontSize: '14px', marginBottom: '12px' }}>
                      {exactPositionMatch ? 'Draws with 4+ numbers in exact same positions' : 'Draws with 4+ matching numbers'}
                    </div>
                    <div style={{ maxHeight: '400px', overflowY: 'auto' }}>
                      {similarDrawsData.slice(0, 50).map((item: any, idx) => {
                        if (!item) return null;
                        const { draw, sorted1, similarDraws } = item;
                        const mostSimilar = similarDraws[0];
                        const sortedMostSimilar = [...mostSimilar.numbers].sort((a, b) => a - b);
                        
                        return (
                          <div 
                            key={idx} 
                            style={{ 
                              marginBottom: '12px', 
                              padding: '12px', 
                              backgroundColor: '#374151', 
                              borderRadius: '8px'
                            }}
                          >
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                              <div style={{ color: '#d1d5db', fontSize: '14px', fontWeight: 'bold' }}>{draw.draw_date}</div>
                              <div style={{ color: '#fbbf24', fontSize: '12px' }}>{similarDraws.length} similar draw(s)</div>
                            </div>
                            <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', marginBottom: '8px' }}>
                              {sorted1.map((num, pos) => {
                                const isMatch = exactPositionMatch 
                                  ? sortedMostSimilar[pos] === num
                                  : mostSimilar.numbers.includes(num);
                                return (
                                  <span key={pos} style={{
                                    width: '28px',
                                    height: '28px',
                                    backgroundColor: isMatch ? '#10b981' : '#3b82f6',
                                    borderRadius: '50%',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    color: '#fff',
                                    fontSize: '12px',
                                    fontWeight: 'bold'
                                  }}>{num}</span>
                                );
                              })}
                            </div>
                            <div style={{ 
                              fontSize: '12px', 
                              color: '#d1d5db',
                              padding: '8px',
                              backgroundColor: '#1f2937',
                              borderRadius: '6px',
                              marginTop: '8px'
                            }}>
                              <div style={{ color: '#fbbf24', marginBottom: '4px' }}>Most Similar: {mostSimilar.draw_date}</div>
                              <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                                {sortedMostSimilar.map((num, pos) => {
                                  const isMatch = exactPositionMatch
                                    ? sorted1[pos] === num
                                    : draw.numbers.includes(num);
                                  return (
                                    <span key={pos} style={{
                                      width: '24px',
                                      height: '24px',
                                      backgroundColor: isMatch ? '#10b981' : '#6366f1',
                                      borderRadius: '50%',
                                      display: 'flex',
                                      alignItems: 'center',
                                      justifyContent: 'center',
                                      color: '#fff',
                                      fontSize: '11px',
                                      fontWeight: 'bold'
                                    }}>{num}</span>
                                  );
                                })}
                              </div>
                              <div style={{ marginTop: '4px', color: '#9ca3af' }}>
                                {exactPositionMatch
                                  ? (() => {
                                      let posMatches = 0;
                                      for (let j = 0; j < sorted1.length; j++) {
                                        if (sorted1[j] === sortedMostSimilar[j]) posMatches++;
                                      }
                                      return `${posMatches} exact position matches`;
                                    })()
                                  : `${draw.numbers.filter(n => mostSimilar.numbers.includes(n)).length} matching numbers`
                                }
                              </div>
                            </div>
                          </div>
                        );
                      })}
                      {similarDrawsData.length > 50 && (
                        <div style={{ color: '#9ca3af', textAlign: 'center', padding: '16px' }}>
                          Showing 50 of {similarDrawsData.length} similar draws
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="ma-card" style={{ backgroundColor: '#1f2937', borderRadius: '12px', padding: '24px', marginBottom: '24px' }}>
                    <h2 style={{ fontSize: '24px', fontWeight: 'bold', color: '#fff', marginBottom: '16px' }}>Hot & Cold Numbers</h2>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))', gap: '24px' }}>
                      <div>
                        <h3 style={{ fontSize: '18px', fontWeight: 'bold', color: '#fff', marginBottom: '12px' }}>Hot Numbers</h3>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                          {analysis.hotNumbers.map(num => (
                            <div key={num} style={{ textAlign: 'center' }}>
                              <div style={{ 
                                width: '48px', 
                                height: '48px', 
                                backgroundColor: '#ef4444', 
                                borderRadius: '50%', 
                                display: 'flex', 
                                alignItems: 'center', 
                                justifyContent: 'center', 
                                color: '#fff', 
                                fontWeight: 'bold',
                                fontSize: '18px',
                                marginBottom: '4px'
                              }}>
                                {num}
                              </div>
                              <div style={{ fontSize: '12px', color: '#9ca3af' }}>{analysis.frequency[num]}x</div>
                            </div>
                          ))}
                        </div>
                      </div>
                      <div>
                        <h3 style={{ fontSize: '18px', fontWeight: 'bold', color: '#fff', marginBottom: '12px' }}>Cold Numbers</h3>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                          {analysis.coldNumbers.map(num => (
                            <div key={num} style={{ textAlign: 'center' }}>
                              <div style={{ 
                                width: '48px', 
                                height: '48px', 
                                backgroundColor: '#3b82f6', 
                                borderRadius: '50%', 
                                display: 'flex', 
                                alignItems: 'center', 
                                justifyContent: 'center', 
                                color: '#fff', 
                                fontWeight: 'bold',
                                fontSize: '18px',
                                marginBottom: '4px'
                              }}>
                                {num}
                              </div>
                              <div style={{ fontSize: '12px', color: '#9ca3af' }}>{analysis.frequency[num]}x</div>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="ma-card" style={{ backgroundColor: '#1f2937', borderRadius: '12px', padding: '24px', marginBottom: '24px' }}>
                    <h2 style={{ fontSize: '24px', fontWeight: 'bold', color: '#fff', marginBottom: '16px' }}>Range Distribution</h2>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: '16px' }}>
                      {Object.entries(analysis.rangeDistribution).map(([range, count]) => {
                        const prevCount = prevAnalysisRef.current?.rangeDistribution[range] || 0;
                        return (
                          <div key={range} style={{ textAlign: 'center' }}>
                            <div style={{ fontSize: '24px', fontWeight: 'bold', color: '#3b82f6' }}>
                              <AnimatedNumber start={prevCount} end={count} duration={0.8} />
                            </div>
                            <div style={{ fontSize: '14px', color: '#9ca3af', marginTop: '4px' }}>{range}</div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div className="ma-card" style={{ backgroundColor: '#1f2937', borderRadius: '12px', padding: '24px' }}>
                    <h2 style={{ fontSize: '24px', fontWeight: 'bold', color: '#fff', marginBottom: '16px' }}>
                      Statistical Analysis
                    </h2>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '16px' }}>
                      <div>
                        <div style={{ color: '#9ca3af', fontSize: '14px' }}>Even/Odd Ratio</div>
                        <div style={{ color: '#fff', fontSize: '24px', fontWeight: 'bold' }}>
                          <AnimatedNumber 
                            start={prevAnalysisRef.current?.evenOddRatio.even || 0}
                            end={analysis.evenOddRatio.even} 
                            duration={0.8}
                          /> : <AnimatedNumber 
                            start={prevAnalysisRef.current?.evenOddRatio.odd || 0}
                            end={analysis.evenOddRatio.odd} 
                            duration={0.8}
                          />
                        </div>
                      </div>
                      <div>
                        <div style={{ color: '#9ca3af', fontSize: '14px' }}>Average Sum</div>
                        <div style={{ color: '#fff', fontSize: '24px', fontWeight: 'bold' }}>
                          <AnimatedNumber 
                            start={prevAnalysisRef.current?.sumAverage || 0}
                            end={analysis.sumAverage} 
                            duration={0.8}
                          />
                        </div>
                      </div>
                      <div>
                        <div style={{ color: '#9ca3af', fontSize: '14px' }}>Total Draws</div>
                        <div style={{ color: '#fff', fontSize: '24px', fontWeight: 'bold' }}>
                          <AnimatedNumber 
                            start={prevAnalysisRef.current ? data.length - 1000 : 0}
                            end={data.length} 
                            duration={0.8}
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                </>
              )}
            </>
          )}
        </div>
      </div>
    </>
  );
}
