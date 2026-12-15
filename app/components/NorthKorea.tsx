'use client';

import { OrbitControls } from "@react-three/drei";
import { Canvas } from "@react-three/fiber";
import React, { useEffect, useRef, useState } from "react";
import { useLoading } from "../contexts/LoadingContext";
import NorthKoreaModel from "./three/NorthKoreaModel";
import Minimap from "./three/Minimap";
import TouchControls from "./TouchControls";
import LobbyOverlay from "./multiplayer/LobbyOverlay";
import PlayerHUD from "./multiplayer/PlayerHUD";
import SquadList from "./multiplayer/SquadList";
import ChatPanel from "./multiplayer/ChatPanel";
import VoicePanel from "./multiplayer/VoicePanel";
import KillFeed from "./multiplayer/KillFeed";
import DeathOverlay from "./multiplayer/DeathOverlay";
import MatchEndStats from "./multiplayer/MatchEndStats";
import { DeathmatchResults, DeathmatchScoreBar } from "./multiplayer/DeathmatchHUD";
import { useRoom, type MatchSettings } from "../lib/multiplayer/useRoom";
import { useStateChannel } from "../lib/multiplayer/useStateChannel";
import { useChat } from "../lib/multiplayer/useChat";
import { useVoice } from "../lib/multiplayer/useVoice";
import { getAnonId } from "../lib/anonId";
import { lazyAudio } from "../lib/lazyAudio";
import type { NetKill, NetProjectile, TankId } from "../lib/multiplayer/types";
import * as THREE from "three";

// Online mode is still "Coming Soon" on the public site. Set
// NEXT_PUBLIC_ENABLE_ONLINE=1 (e.g. in .env.local) to enable the button.
const ONLINE_ENABLED = process.env.NEXT_PUBLIC_ENABLE_ONLINE === "1";

const TOUCH_QUERY = "(hover: none) and (pointer: coarse)";

interface WindowWithWebkitAudioContext extends Window {
  webkitAudioContext?: typeof AudioContext;
}

/** Small dismissible help card (keyboard help on desktop, touch help on phones). */
const HelpCard: React.FC<{
  title: string;
  rows: string[][];
  onClose: () => void;
  style: React.CSSProperties;
}> = ({ title, rows, onClose, style }) => (
  <div
    role="dialog"
    aria-label={title}
    style={{
      position: "absolute",
      zIndex: 60,
      background: "rgba(15,15,15,0.95)",
      border: "1px solid rgba(255,255,255,0.18)",
      color: "white",
      padding: "12px 14px",
      borderRadius: "14px",
      fontSize: "13px",
      lineHeight: 1.7,
      ...style,
    }}
  >
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16, marginBottom: 6 }}>
      <strong style={{ fontSize: "14px" }}>{title}</strong>
      <button
        type="button"
        className="tank-help-close"
        onClick={onClose}
        aria-label="Close help"
      >
        ×
      </button>
    </div>
    <div style={{ display: "grid", gridTemplateColumns: "auto 1fr", columnGap: "14px" }}>
      {rows.map(([k, v]) => (
        <React.Fragment key={k}>
          <span style={{ opacity: 0.7, textAlign: "right" }}>{k}</span>
          <span>{v}</span>
        </React.Fragment>
      ))}
    </div>
  </div>
);

const NorthKorea: React.FC = () => {
  const { completeLoading } = useLoading();
  const [isPlaying, setIsPlaying] = useState(false);
  const [scrollAttempts, setScrollAttempts] = useState(0);
  const [showScrollHint, setShowScrollHint] = useState(false);
  const lastScrollTime = useRef(0);
  const [playerPosition, setPlayerPosition] = useState(
    new THREE.Vector3(0, -0.05, 0)
  );
  const [enemyPosition, setEnemyPosition] = useState(
    new THREE.Vector3(25, -0.05, 0)
  );
  const [playerHealth, setPlayerHealth] = useState(100);
  const [enemyHealth, setEnemyHealth] = useState(1000);
  const [gameOver, setGameOver] = useState<"player" | "enemy" | null>(null);
  const [gameKey, setGameKey] = useState(0);
  const [showCountdown, setShowCountdown] = useState(false);
  const [countdownValue, setCountdownValue] = useState(4);
  const lastCountdownValue = useRef(5);
  // Full controls card, toggled with H (hidden by default: a permanent
  // controls panel just covers the battlefield).
  const [showControls, setShowControls] = useState(false);
  // Touch help card, opened with the "?" button on touch screens.
  const [showTouchHelp, setShowTouchHelp] = useState(false);
  // Squad scoreboard, shown while Tab is held.
  const [showSquadBoard, setShowSquadBoard] = useState(false);

  // Multiplayer (Phase 2): LobbyOverlay → presence channel → state channel.
  // The local AI EnemyTank is replaced by a server-authoritative boss whose
  // state is broadcast from backend/boss_loop.py at 5Hz. Player tanks
  // broadcast their own state at 10Hz and render each other via RemoteTank.
  const [lobbyComplete, setLobbyComplete] = useState(false);
  const [selfTankId, setSelfTankId] = useState<TankId>("dprk");
  // null = mode not chosen yet, false = offline, true = online
  const [multiplayerMode, setMultiplayerMode] = useState<boolean | null>(null);
  const room = useRoom();
  // Mode picked in the lobby: boss raid or deathmatch (with its rules).
  const [matchSettings, setMatchSettings] = useState<MatchSettings | null>(null);
  const isDeathmatch = multiplayerMode === true && matchSettings?.mode === "deathmatch";
  const anonId = typeof window !== "undefined" ? getAnonId() : "";

  // Inbound projectile queue drained by NorthKoreaModel each frame. Kept
  // off React state to avoid re-render churn at machine-gun cadence (~40Hz).
  const incomingProjectilesRef = useRef<NetProjectile[]>([]);

  // Pending heal queue: parent pushes +N when backend confirms a pickup,
  // NorthKoreaModel drains it inside useFrame and applies to playerHealth.
  // Ref instead of state so we don't trigger re-renders for heals.
  const pendingHealRef = useRef<number>(0);

  // SFX for other players' shots and pickups. Created without downloading
  // (lazyAudio) and fetched when a match starts, so they don't compete
  // with the hero scene on page load but still play instantly in-game.
  const remoteShellAudioRef = useRef<HTMLAudioElement | null>(null);
  const remoteBulletAudioRef = useRef<HTMLAudioElement | null>(null);
  const pickupAudioRef = useRef<HTMLAudioElement | null>(null);
  useEffect(() => {
    remoteShellAudioRef.current = lazyAudio("/assets/audio/shell-firing.mp3", 0.45);
    remoteBulletAudioRef.current = lazyAudio("/assets/audio/machine-gun-firing.mp3", 0.25);
    pickupAudioRef.current = lazyAudio("/assets/audio/item-pickup.mp3", 0.7);
  }, []);
  useEffect(() => {
    if (!isPlaying) return;
    for (const ref of [remoteShellAudioRef, remoteBulletAudioRef, pickupAudioRef]) {
      const audio = ref.current;
      if (audio && audio.readyState === 0) audio.load();
    }
  }, [isPlaying]);

  const handleRemoteProjectile = (p: NetProjectile) => {
    incomingProjectilesRef.current.push(p);
    // Play the fire sound. Reset currentTime so rapid shots still trigger.
    const audio = p.kind === "bullet"
      ? remoteBulletAudioRef.current
      : remoteShellAudioRef.current;
    if (audio) {
      try {
        audio.currentTime = 0;
        void audio.play();
      } catch {
        /* browsers may throw if user hasn't interacted — ignore */
      }
    }
  };

  // Recent kill events for the on-screen kill feed. Entries auto-expire
  // after ~6 seconds via a periodic sweep — much simpler than per-entry
  // setTimeout bookkeeping.
  const [recentKills, setRecentKills] = useState<NetKill[]>([]);
  const handleKills = (kills: NetKill[]) => {
    setRecentKills((prev) => [...prev, ...kills].slice(-8));
    // Every tank death gets the explosion sound: full volume when it's
    // you, a bit quieter for a teammate. Your own death also gets the
    // scream, as at the end of an offline match.
    for (const k of kills) {
      playExplosionSound(k.victim === anonId ? 1 : 0.6);
      if (k.victim === anonId) playScreamSound();
    }
  };
  useEffect(() => {
    if (recentKills.length === 0) return;
    const sweep = setInterval(() => {
      const cutoff = Date.now() - 6000;
      setRecentKills((prev) => {
        const next = prev.filter((k) => k.ts >= cutoff);
        return next.length === prev.length ? prev : next;
      });
    }, 1000);
    return () => clearInterval(sweep);
  }, [recentKills.length]);

  // Only open the realtime websocket once the player actually clicks
  // play. Visitors who load the page but never join don't burn a free-tier
  // realtime connection slot (cap = 200 concurrent on Supabase Free).
  const stateChannel = useStateChannel(
    multiplayerMode ? room.roomId : null,
    anonId,
    {
      onProjectile: handleRemoteProjectile,
      onKills: handleKills,
      enabled: multiplayerMode && isPlaying,
    },
  );
  // Deathmatch rooms reuse the boss broadcast for the roster and scores but
  // have no boss.
  const remoteBossState = isDeathmatch ? null : stateChannel.boss;
  const dmState = isDeathmatch ? stateChannel.boss?.dm ?? null : null;
  const dmIntermission = !!dmState && dmState.phase !== "playing";
  const showScoreboard = !!remoteBossState && remoteBossState.hp <= 0;

  // Latest server-authoritative view of the local player (hp, alive, kills,
  // deaths). NorthKoreaModel reconciles local HP to this on every change.
  const serverSelfState = stateChannel.players.find((p) => p.id === anonId) ?? null;

  // Phase 4: text chat. Identity comes from the room presence self entry
  // (set by useRoom on join). Falls back to "Anon" before joining.
  // "X joined / left the game" notices, shown in the chat area. Diffed from
  // the presence list: when a tab closes, its presence drops right away.
  const [roomNotices, setRoomNotices] = useState<
    Array<{ key: string; text: string; ts: number }>
  >([]);
  const knownPlayersRef = useRef<Map<string, string> | null>(null);
  useEffect(() => {
    if (room.status !== "joined") {
      knownPlayersRef.current = null;
      return;
    }
    const current = new Map(room.players.map((p) => [p.anonId, p.name]));
    const known = knownPlayersRef.current;
    knownPlayersRef.current = current;
    if (!known) return; // first list after joining: everyone was already here
    const now = Date.now();
    const notes: Array<{ key: string; text: string; ts: number }> = [];
    for (const [id, name] of current) {
      if (!known.has(id) && id !== anonId) {
        notes.push({ key: `join-${id}-${now}`, text: `${name} joined the game`, ts: now });
      }
    }
    for (const [id, name] of known) {
      if (!current.has(id) && id !== anonId) {
        notes.push({ key: `left-${id}-${now}`, text: `${name} left the game`, ts: now });
        // Remove their tank now instead of waiting for it to go stale.
        stateChannel.remoteTanksRef.current.delete(id);
      }
    }
    if (notes.length) setRoomNotices((prev) => [...prev, ...notes].slice(-20));
  }, [room.players, room.status]); // re-diff only when the roster changes

  const chat = useChat({
    roomId: room.roomId,
    selfAnonId: anonId,
    selfName: room.self?.name ?? "Anon",
    selfCountry: room.self?.country ?? "",
  });

  // Phase 5: voice chat. Connects only when in a room and the section is
  // visible. Push-to-talk on V (handled inside VoicePanel).
  const voice = useVoice({
    roomId: room.roomId,
    selfAnonId: anonId,
    enabled: isPlaying && room.status === "joined",
  });

  // Report boss damage to the authoritative backend. We do not decrement HP
  // locally — the next NetBoss broadcast will reflect the new value.
  const reportBossDamage = (amount: number) => {
    if (!anonId || !room.roomId) return;
    void fetch("/api/boss/damage", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ amount, from_id: anonId, room_id: room.roomId }),
    }).catch(() => {
      /* swallow — boss state will recover on next broadcast */
    });
  };

  // Server-auth friendly fire. NorthKoreaModel calls this when a LOCAL
  // projectile hits a REMOTE tank; we POST /api/player/damage with self
  // as the attacker. The backend arbitrates damage + kill credit and
  // broadcasts the new HP for everyone.
  const reportPlayerDamage = (
    toAnonId: string,
    amount: number,
    weapon: "shell" | "bullet",
  ) => {
    if (!anonId || !room.roomId || !toAnonId || toAnonId === anonId) return;
    void fetch("/api/player/damage", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        room_id: room.roomId,
        from_id: anonId,
        to_id: toAnonId,
        amount,
        weapon,
      }),
    }).catch(() => {
      /* swallow — next broadcast will reconcile */
    });
  };

  // Server-auth incoming damage. NorthKoreaModel calls this when an INCOMING
  // remote/boss projectile hits the LOCAL player. We POST with from_id set
  // to the shooter (or "boss") and to_id=self so the backend credits the
  // kill to the right attacker.
  const reportIncomingHit = (
    fromId: string,
    amount: number,
    weapon: "shell" | "bullet",
  ) => {
    if (!anonId || !room.roomId || !fromId) return;
    void fetch("/api/player/damage", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        room_id: room.roomId,
        from_id: fromId,
        to_id: anonId,
        amount,
        weapon,
      }),
    }).catch(() => {
      /* swallow — next broadcast will reconcile */
    });
  };

  // 1Hz position heartbeat so the backend boss AI can target us.
  // We tried reading positions from the Supabase Realtime websocket,
  // but Supabase doesn't fan out websocket-published broadcasts to other
  // websocket subscribers (only the REST broadcast API delivers to all).
  // So we keep a simple 1Hz HTTP heartbeat. Cost: ~1 req/sec/player,
  // well within free-tier limits even at 200 players.
  const playerPositionRef = useRef(playerPosition);
  playerPositionRef.current = playerPosition;
  // Also runs (every 10s, idle) while joined but not yet playing, so the
  // backend's ghost sweep knows this seat is still occupied.
  useEffect(() => {
    if (!multiplayerMode || !anonId || !room.roomId) return;
    const tick = () => {
      const pos = playerPositionRef.current;
      // A tab in the background (or a phone switched to another app) stops
      // drawing frames, so its tank can't take hits. Reported as playing,
      // the boss parked next to that immortal tank and stopped chasing
      // everyone else. Report it as idle: the server stops targeting it.
      const hidden = document.visibilityState === "hidden";
      void fetch("/api/player/heartbeat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          room_id: room.roomId,
          anon_id: anonId,
          x: pos.x,
          z: pos.z,
          idle: !isPlaying || hidden,
        }),
      }).catch(() => undefined);
    };
    tick();
    const interval = setInterval(tick, isPlaying ? 1000 : 10_000);
    // Tell the server straight away when the tab hides or comes back.
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [multiplayerMode, isPlaying, anonId, room.roomId]);

  // Wake the game server as soon as Online is chosen (while the player is
  // still typing a callsign), and keep trying until it answers. Render's
  // free plan sleeps after 15 min idle and the first request through the
  // Netlify function times out (~30s) while it boots.
  const [serverAwake, setServerAwake] = useState(false);
  // Gave up after 4 minutes; the note then offers Retry (bumps wakeRun).
  const [wakeFailed, setWakeFailed] = useState(false);
  const [wakeRun, setWakeRun] = useState(0);
  const [wakeStartedAt, setWakeStartedAt] = useState(0);
  useEffect(() => {
    if (!multiplayerMode) return;
    let cancelled = false;
    const deadline = Date.now() + 4 * 60_000;
    setWakeFailed(false);
    setWakeStartedAt(Date.now());
    const attempt = async () => {
      while (!cancelled && Date.now() < deadline) {
        try {
          const res = await fetch("/api/boss/health", { cache: "no-store" });
          const data = await res.json().catch(() => ({}));
          if (res.ok && data?.ok !== false) {
            if (!cancelled) setServerAwake(true);
            return;
          }
        } catch {
          /* still waking */
        }
        await new Promise((r) => setTimeout(r, 3000));
      }
      if (!cancelled) setWakeFailed(true);
    };
    void attempt();
    return () => {
      cancelled = true;
    };
  }, [multiplayerMode, wakeRun]);
  // Seconds spent waiting for the server, for the note (ticks once a second).
  const [, setWaitTick] = useState(0);
  const waitingForServer =
    isPlaying && multiplayerMode === true && room.status === "joined" && !stateChannel.boss;
  useEffect(() => {
    if (!waitingForServer) return;
    const t = setInterval(() => setWaitTick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [waitingForServer]);
  // A hover on Online starts waking the server a moment before the click.
  const prewokeRef = useRef(false);
  const prewakeServer = () => {
    if (prewokeRef.current) return;
    prewokeRef.current = true;
    void fetch("/api/boss/health", { cache: "no-store" }).catch(() => undefined);
  };
  // Deathmatch: joining a match already in progress uses that match's
  // rules, which can differ from what was picked in the lobby.
  useEffect(() => {
    if (room.match) setMatchSettings(room.match);
  }, [room.match]);

  const leaveOnlineMatch = () => {
    void room.leave();
    setLobbyComplete(false);
    setMatchSettings(null);
    setMultiplayerMode(null);
    setRecentKills([]);
  };

  // Server-warm ping: Render Free sleeps the backend after 15 min of
  // idle. While someone is actively playing we ping /api/boss/health
  // every 10 min so the backend never goes to sleep mid-match. The
  // backend can sleep freely between active sessions when nobody's
  // playing — no cost to wake on the next visit, just a ~30s delay.
  useEffect(() => {
    if (!multiplayerMode || !isPlaying) return;
    const tick = () => {
      void fetch("/api/boss/health").catch(() => undefined);
    };
    tick();
    const interval = setInterval(tick, 10 * 60 * 1000);
    return () => clearInterval(interval);
  }, [multiplayerMode, isPlaying]);


  // Try to claim a pickup. Backend arbitrates first-wins. On success the
  // backend returns { ok: true, heal }, we push +heal into the ref so
  // NorthKoreaModel applies it on the next frame, and we play the chime.
  const handlePickupTake = (pickupId: string) => {
    if (!anonId || !room.roomId) return;
    void fetch("/api/boss/pickup/take", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        pickup_id: pickupId,
        from_id: anonId,
        room_id: room.roomId,
      }),
    })
      .then((r) => r.json())
      .then((data) => {
        if (data?.ok && typeof data.heal === "number") {
          pendingHealRef.current += data.heal;
          playPickupSound();
        }
      })
      .catch(() => {
        /* swallow — pickup will reappear on next broadcast if not consumed */
      });
  };

  const playScreamSound = () => {
    const audio = new Audio("/assets/audio/scream.mp3");
    audio.volume = 0.7;
    void audio.play().catch(() => undefined);
  };

  // Sound effects are loaded once and reused. Collision and turning code
  // call these on EVERY frame while it's happening (60-120x/s), and the old
  // `new Audio(...)` per call created and decoded hundreds of players per
  // second — that was the stutter when tanks collided or turned.
  const soundsRef = useRef<Record<string, HTMLAudioElement>>({});
  const lastCrashAtRef = useRef(0);
  const getSound = (src: string, volume: number) => {
    let audio = soundsRef.current[src];
    if (!audio) {
      audio = new Audio(src);
      audio.preload = "auto";
      audio.volume = volume;
      soundsRef.current[src] = audio;
    }
    return audio;
  };
  const restart = (audio: HTMLAudioElement) => {
    try {
      audio.currentTime = 0;
      void audio.play().catch(() => undefined);
    } catch {
      /* autoplay blocked or not loaded yet — skip this one */
    }
  };

  const playCrashSound = () => {
    const now = performance.now();
    if (now - lastCrashAtRef.current < 600) return;
    lastCrashAtRef.current = now;
    restart(getSound("/assets/audio/crash.wav", 0.5));
  };

  const playExplosionSound = (volume = 1) => {
    // Explosions can overlap; reuse the loaded clip, copy it if it's busy.
    const base = getSound("/assets/audio/explosion.wav", 1);
    const audio = base.paused || base.ended ? base : (base.cloneNode(true) as HTMLAudioElement);
    audio.volume = volume;
    restart(audio);
  };

  // Boss death: a double explosion when its HP first hits 0.
  const bossAliveRef = useRef(true);
  const bossHp = stateChannel.boss?.hp;
  useEffect(() => {
    if (bossHp === undefined) return;
    const alive = bossHp > 0;
    if (bossAliveRef.current && !alive) {
      playExplosionSound(1);
      setTimeout(() => playExplosionSound(0.8), 350);
    }
    bossAliveRef.current = alive;
  }, [bossHp]); // only re-run when the boss HP changes

  const playSkidSound = () => {
    const audio = getSound("/assets/audio/skid.wav", 0.5);
    if (!audio.paused && !audio.ended) return; // let the current skid finish
    restart(audio);
  };

  // Plays the preloaded item-pickup.mp3 from the start. Reset currentTime
  // so back-to-back pickups still trigger the sound.
  const playPickupSound = () => {
    const audio = pickupAudioRef.current;
    if (!audio) return;
    try {
      audio.currentTime = 0;
      void audio.play();
    } catch {
      /* browsers may throw if user hasn't interacted — ignore */
    }
  };

  const playCountdownBeep = (isStart = false) => {
    const audioContext = new (window.AudioContext ||
      (window as WindowWithWebkitAudioContext).webkitAudioContext)();
    const oscillator = audioContext.createOscillator();
    const gainNode = audioContext.createGain();

    oscillator.connect(gainNode);
    gainNode.connect(audioContext.destination);

    if (isStart) {
      // Start sound - higher pitch, longer duration
      oscillator.frequency.setValueAtTime(1200, audioContext.currentTime);
      oscillator.type = "sine";
      gainNode.gain.setValueAtTime(0.4, audioContext.currentTime);
      gainNode.gain.exponentialRampToValueAtTime(
        0.01,
        audioContext.currentTime + 0.5
      );
      oscillator.start(audioContext.currentTime);
      oscillator.stop(audioContext.currentTime + 0.5);
    } else {
      // Countdown beep - standard beep
      oscillator.frequency.setValueAtTime(800, audioContext.currentTime);
      oscillator.type = "square";
      gainNode.gain.setValueAtTime(0.3, audioContext.currentTime);
      gainNode.gain.exponentialRampToValueAtTime(
        0.01,
        audioContext.currentTime + 0.2
      );
      oscillator.start(audioContext.currentTime);
      oscillator.stop(audioContext.currentTime + 0.2);
    }
  };

  const handleRestart = () => {
    setGameOver(null);
    setPlayerHealth(100);
    setEnemyHealth(1000);
    setPlayerPosition(new THREE.Vector3(0, -0.05, 0));
    setEnemyPosition(new THREE.Vector3(25, -0.05, 0));
    setGameKey((prev) => prev + 1); // Force remount
    lastCountdownValue.current = 5; // Reset countdown
  };

  const getHealthColor = (healthPercent: number) => {
    if (healthPercent > 50) return "#34c759";
    if (healthPercent > 25) return "#ffcc00";
    if (healthPercent > 10) return "#ff9500";
    return "#ff3b30";
  };

  useEffect(() => {
    const handleWheel = () => {
      if (!isPlaying) {
        const now = Date.now();
        if (now - lastScrollTime.current > 100) {
          setScrollAttempts((prev) => prev + 1);
          lastScrollTime.current = now;

          if (scrollAttempts > 3) {
            setShowScrollHint(true);
            setTimeout(() => setShowScrollHint(false), 3000);
          }
        }
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isPlaying) {
        setIsPlaying(false);
      }
    };

    window.addEventListener("wheel", handleWheel, { passive: true });
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("wheel", handleWheel);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [scrollAttempts, isPlaying]);

  // HUD keys: hold Tab for the squad scoreboard, H toggles the controls card.
  useEffect(() => {
    if (!isPlaying) return;
    const typing = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      return !!t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA");
    };
    const onDown = (e: KeyboardEvent) => {
      if (typing(e)) return;
      if (e.key === "Tab") {
        e.preventDefault(); // don't move focus around the page
        setShowSquadBoard(true);
      } else if ((e.key === "h" || e.key === "H") && !e.repeat) {
        setShowControls((v) => !v);
      }
    };
    const onUp = (e: KeyboardEvent) => {
      if (e.key === "Tab") setShowSquadBoard(false);
    };
    const onBlur = () => setShowSquadBoard(false);
    window.addEventListener("keydown", onDown);
    window.addEventListener("keyup", onUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onDown);
      window.removeEventListener("keyup", onUp);
      window.removeEventListener("blur", onBlur);
      setShowSquadBoard(false);
    };
  }, [isPlaying]);

  // Hide the site-wide AI chat bubble while a match is on screen.
  useEffect(() => {
    if (!isPlaying) return;
    document.body.dataset.tankGame = "on";
    return () => {
      delete document.body.dataset.tankGame;
    };
  }, [isPlaying]);

  // Mark the online lobby as open (touch screens hide the AI chat bubble
  // over it; see App.css).
  const lobbyOpen = multiplayerMode === true && !lobbyComplete;
  useEffect(() => {
    if (!lobbyOpen) return;
    document.body.dataset.tankLobby = "on";
    return () => {
      delete document.body.dataset.tankLobby;
    };
  }, [lobbyOpen]);

  // Touch screens: line the game up with the screen and hold the page still,
  // otherwise dragging on the HUD scrolls the match away.
  const sectionRef = useRef<HTMLElement>(null);
  const [isTouch, setIsTouch] = useState(false);
  useEffect(() => setIsTouch(window.matchMedia(TOUCH_QUERY).matches), []);
  useEffect(() => {
    if (!isPlaying || !isTouch) return;
    sectionRef.current?.scrollIntoView({ block: "start" });
    const root = document.documentElement;
    const previous = root.style.overflow;
    root.style.overflow = "hidden";
    return () => {
      root.style.overflow = previous;
    };
  }, [isPlaying, isTouch]);

  return (
    <section ref={sectionRef} id="hero" className="tank-hero" style={{ height: "100vh", position: "relative" }}>
      {/* Mode selection → lobby (online) → play */}
      {/* Also shown after exiting an offline match, so it can be replayed. On
          touch screens it also keeps the page scrollable: the canvas below
          swallows swipes. */}
      {multiplayerMode !== true && !isPlaying && (
        <div
          style={{
            position: "absolute",
            inset: 0,
            zIndex: 30,
            background: "rgba(0,0,0,0.35)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            backdropFilter: "blur(1px)",
          }}
        >
          <div
            style={{
              textAlign: "center",
              color: "white",
              maxWidth: 520,
              padding: "2.5rem 2.5rem",
              background:
                "radial-gradient(ellipse at center, rgba(0,0,0,0.55) 0%, rgba(0,0,0,0.35) 45%, rgba(0,0,0,0) 75%)",
              textShadow: "0 1px 3px rgba(0,0,0,0.85), 0 0 14px rgba(0,0,0,0.6)",
            }}
          >
            <div style={{ marginBottom: "2.25rem" }}>
              <div style={{ fontSize: "clamp(1.8rem, 3.4vw, 2.6rem)", fontWeight: 700, letterSpacing: "-0.01em" }}>
                Lim Jun Hao
              </div>
              <div style={{ fontSize: "1rem", opacity: 0.9, marginTop: 4 }}>
                Software Engineer · 3D Web Experiences
              </div>
            </div>
            <h2 style={{ fontSize: "1.15rem", fontWeight: 600, marginBottom: "0.35rem" }}>
              Tank Battle
            </h2>
            <p style={{ fontSize: "0.95rem", opacity: 0.9, marginBottom: "1.5rem" }}>
              Play a round, or scroll to explore
            </p>

            <div style={{ display: "flex", flexWrap: "wrap", gap: "1rem", justifyContent: "center" }}>
              {/* Offline */}
              <button
                className="tank-menu-btn"
                onClick={() => {
                  if (gameOver) handleRestart();
                  setMultiplayerMode(false);
                  setIsPlaying(true);
                }}
              >
                Offline
                <div style={{ fontSize: "0.8rem", opacity: 0.85, marginTop: 4 }}>
                  Single Player vs AI
                </div>
              </button>

              {/* Online — gated behind NEXT_PUBLIC_ENABLE_ONLINE=1 */}
              <button
                className="tank-menu-btn"
                disabled={!ONLINE_ENABLED}
                onPointerEnter={ONLINE_ENABLED ? prewakeServer : undefined}
                onFocus={ONLINE_ENABLED ? prewakeServer : undefined}
                onClick={() => {
                  if (ONLINE_ENABLED) setMultiplayerMode(true);
                }}
              >
                Online
                <div style={{ fontSize: "0.8rem", opacity: 0.85, marginTop: 4 }}>
                  {ONLINE_ENABLED ? "Boss raid or deathmatch" : "Coming Soon"}
                </div>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Multiplayer lobby (online mode only) */}
      {multiplayerMode === true && !lobbyComplete && (
        <LobbyOverlay
          onCancel={() => setMultiplayerMode(null)}
          onReady={(opts) => {
            setSelfTankId(opts.tankId);
            setMatchSettings(opts.match);
            setLobbyComplete(true);
            void room.join(opts);
            // DEPLOY already was the click: go straight into the match.
            // The "Click to start" screen below is only for coming back
            // after Esc.
            setIsPlaying(true);
          }}
        />
      )}

      {/* Resume screen after Esc (online mode only) */}
      {multiplayerMode === true && lobbyComplete && !isPlaying && (
        <div
          style={{
            position: "absolute",
            inset: 0,
            zIndex: 30,
            background: "rgba(0,0,0,0.7)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            backdropFilter: "blur(5px)",
            cursor: "pointer",
          }}
          onClick={() => setIsPlaying(true)}
        >
          <div style={{ textAlign: "center", color: "white" }}>
            <div
              style={{
                width: 100,
                height: 100,
                borderRadius: "50%",
                background: "rgba(255,255,255,0.2)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                margin: "0 auto 1rem",
                border: "3px solid rgba(255,255,255,0.5)",
                transition: "all 0.3s ease",
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.background = "rgba(255,255,255,0.3)";
                e.currentTarget.style.transform = "scale(1.1)";
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.background = "rgba(255,255,255,0.2)";
                e.currentTarget.style.transform = "scale(1)";
              }}
            >
              <div
                style={{
                  width: 0,
                  height: 0,
                  borderLeft: "25px solid white",
                  borderTop: "15px solid transparent",
                  borderBottom: "15px solid transparent",
                  marginLeft: 8,
                }}
              />
            </div>
            <h2 style={{ fontSize: "2rem", fontWeight: 700, marginBottom: "0.5rem" }}>
              Tank Battle Online
            </h2>
            <p style={{ fontSize: "1.1rem", opacity: 0.9 }}>
              Click to resume
            </p>
            {matchSettings && (
              <p style={{ fontSize: "0.9rem", opacity: 0.6, marginTop: "0.4rem" }}>
                {matchSettings.mode === "deathmatch"
                  ? `Deathmatch · first to ${matchSettings.killTarget} · ${
                      matchSettings.rounds === 1 ? "1 round" : `best of ${matchSettings.rounds}`
                    }`
                  : "Boss raid"}
              </p>
            )}
            {/* Leave the room to pick another mode or settings */}
            <button
              onClick={(e) => {
                e.stopPropagation();
                leaveOnlineMatch();
              }}
              style={{
                marginTop: "1.4rem",
                padding: "0.6rem 1.4rem",
                borderRadius: 10,
                border: "1px solid rgba(255,255,255,0.35)",
                background: "rgba(255,255,255,0.08)",
                color: "white",
                fontSize: "0.95rem",
                cursor: "pointer",
              }}
            >
              Leave match
            </button>
          </div>
        </div>
      )}
      <div
        className="tank-hero-stage absolute inset-0 z-10"
        style={{ height: "100vh", pointerEvents: isPlaying ? "auto" : "none" }}
      >
        <Canvas
          shadows
          camera={{ position: [0, 0, 5], fov: 45 }}
          style={{ pointerEvents: "auto" }}
          onCreated={() => {
            // Once Three.js canvas is created, complete loading
            setTimeout(completeLoading, 1000);
          }}
        >
          <ambientLight intensity={0.5} />
          <spotLight
            position={[10, 10, 10]}
            angle={0.15}
            penumbra={1}
            intensity={1}
            castShadow
          />
          <pointLight position={[-10, -10, -10]} intensity={0.5} />
          <NorthKoreaModel
            key={gameKey}
            multiplayerMode={multiplayerMode}
            remoteBoss={remoteBossState}
            randomRespawn={isDeathmatch}
            remoteTanksRef={stateChannel.remoteTanksRef}
            remotePlayersRef={stateChannel.playersRef}
            selfAnonId={anonId}
            selfTankId={selfTankId}
            sendTank={stateChannel.sendTank}
            sendProjectile={stateChannel.sendProjectile}
            incomingProjectilesRef={incomingProjectilesRef}
            onBossHit={reportBossDamage}
            pickups={stateChannel.pickups}
            onPickupTake={handlePickupTake}
            pendingHealRef={pendingHealRef}
            onPlayerDamage={reportPlayerDamage}
            onIncomingHit={reportIncomingHit}
            serverSelfState={serverSelfState ? { hp: serverSelfState.hp, alive: serverSelfState.alive } : null}
            isActive={isPlaying && !gameOver && !showScoreboard && !dmIntermission}
            onPositionsUpdate={(playerPos, enemyPos) => {
              setPlayerPosition(playerPos);
              setEnemyPosition(enemyPos);
            }}
            onHealthUpdate={(playerHP, enemyHP) => {
              setPlayerHealth(playerHP);
              setEnemyHealth(enemyHP);
            }}
            onGameOver={(winner) => {
              setGameOver(winner);
              playScreamSound();
            }}
            onCountdown={(show, value) => {
              setShowCountdown(show);
              setCountdownValue(value);

              // Play countdown beep for 4,3,2,1 and start sound for 0
              if (show && value !== lastCountdownValue.current) {
                if (value > 0) {
                  playCountdownBeep(false); // Countdown beep for 4,3,2,1
                } else {
                  playCountdownBeep(true); // Start sound for 0
                }
                lastCountdownValue.current = value;
              }
            }}
            onCrash={playCrashSound}
            onExplosion={playExplosionSound}
            onSkid={playSkidSound}
          />
          <OrbitControls
            makeDefault
            enabled={isPlaying}
            enableZoom={isPlaying}
            enablePan={isPlaying}
            enableRotate={isPlaying}
            autoRotate={false}
            minDistance={0.5}
            maxDistance={50}
            enableDamping={true}
            dampingFactor={0.05}
          />
        </Canvas>

        {/* Top-left column: minimap, then the compact ally list under it */}
        {isPlaying && !gameOver && (
          <div
            style={{
              position: "absolute",
              top: "16px",
              left: "16px",
              zIndex: 15,
              display: "flex",
              flexDirection: "column",
              alignItems: "flex-start",
              gap: "10px",
              pointerEvents: "none",
            }}
          >
            <Minimap
              inline
              playerPosition={playerPosition}
              enemyPosition={
                !multiplayerMode
                  ? enemyPosition
                  : remoteBossState
                    ? new THREE.Vector3(remoteBossState.p[0], 0, remoteBossState.p[2])
                    : null
              }
              boundaryLimit={48}
              alliesRef={multiplayerMode ? stateChannel.remoteTanksRef : undefined}
            />
            {room.status === "joined" && (
              <SquadList
                players={room.players}
                selfAnonId={room.self?.anonId ?? null}
                serverRoster={stateChannel.players}
                peerRtt={stateChannel.peerRtt}
              />
            )}
            {room.status === "connecting" && (
              <div
                style={{
                  color: "rgba(255,255,255,0.75)",
                  fontSize: "12px",
                  textShadow: "0 1px 2px rgba(0,0,0,0.8)",
                }}
              >
                Joining squad…
              </div>
            )}
          </div>
        )}

        {/* No word from the game server yet: it's still waking up */}
        {waitingForServer && (
          <div
            className="tank-waking"
            style={{
              position: "absolute",
              top: "52px",
              left: "50%",
              transform: "translateX(-50%)",
              zIndex: 21,
              padding: "4px 12px",
              borderRadius: "999px",
              background: "rgba(0,0,0,0.6)",
              color: "#fff",
              fontSize: "12px",
              pointerEvents: wakeFailed ? "auto" : "none",
              whiteSpace: "nowrap",
            }}
          >
            {wakeFailed ? (
              <>
                The game server didn&apos;t wake up.{" "}
                <button
                  onClick={() => setWakeRun((n) => n + 1)}
                  style={{
                    background: "none",
                    border: "none",
                    color: "#5ab0ff",
                    font: "inherit",
                    fontWeight: 700,
                    cursor: "pointer",
                    padding: 0,
                  }}
                >
                  Retry
                </button>
              </>
            ) : serverAwake ? (
              isDeathmatch ? "Joining the match…" : "Boss incoming…"
            ) : (
              // The free server sleeps when nobody plays; waking takes ~1 min.
              `Waking the game server (it sleeps when idle, about 1 min)… ${Math.max(
                0,
                Math.round((Date.now() - wakeStartedAt) / 1000),
              )}s`
            )}
          </div>
        )}

        {/* Deathmatch with nobody to fight yet */}
        {isPlaying && isDeathmatch && dmState && !dmIntermission && stateChannel.players.length < 2 && (
          <div
            className="tank-waking"
            style={{
              position: "absolute",
              top: "72px",
              left: "50%",
              transform: "translateX(-50%)",
              zIndex: 21,
              padding: "4px 12px",
              borderRadius: "999px",
              background: "rgba(0,0,0,0.6)",
              color: "#fff",
              fontSize: "12px",
              pointerEvents: "none",
              whiteSpace: "nowrap",
            }}
          >
            Waiting for opponents…
          </div>
        )}

        {/* Squad scoreboard while Tab is held */}
        {isPlaying && room.status === "joined" && showSquadBoard && (
          <PlayerHUD
            players={room.players}
            selfAnonId={room.self?.anonId ?? null}
            serverRoster={stateChannel.players}
            peerRtt={stateChannel.peerRtt}
          />
        )}

        {/* Phase 4: text chat */}
        {isPlaying && room.status === "joined" && (
          <ChatPanel
            messages={chat.messages}
            notices={roomNotices}
            selfAnonId={anonId}
            onSend={chat.send}
          />
        )}

        {/* Phase 5: voice chat (push-to-talk on V) */}
        {isPlaying && room.status === "joined" && (
          <VoicePanel voice={voice} bottomOffset={20} />
        )}

        {/* Kill feed (top-center below boss bar) */}
        {isPlaying && room.status === "joined" && recentKills.length > 0 && (
          <KillFeed
            kills={recentKills}
            players={stateChannel.players}
            selfAnonId={anonId}
            names={Object.fromEntries(room.players.map((p) => [p.anonId, p.name]))}
          />
        )}

        {/* Death overlay: server says we're dead, show respawn countdown */}
        {isPlaying && serverSelfState && !serverSelfState.alive && !showScoreboard && !dmIntermission && (
          <DeathOverlay
            lastKill={recentKills.filter((k) => k.victim === anonId).slice(-1)[0] ?? null}
            players={stateChannel.players}
            names={Object.fromEntries(room.players.map((p) => [p.anonId, p.name]))}
          />
        )}


        {/* Match-end stats screen — shows until backend broadcasts a fresh boss */}
        {isPlaying && showScoreboard && (
          <MatchEndStats
            players={stateChannel.players}
            presence={room.players}
            selfAnonId={anonId}
            onLeave={() => {
              leaveOnlineMatch();
              setIsPlaying(false);
            }}
          />
        )}

        {/* Deathmatch: results between rounds and after the match */}
        {isPlaying && dmState && dmIntermission && (
          <DeathmatchResults
            dm={dmState}
            players={stateChannel.players}
            presence={room.players}
            selfAnonId={anonId}
            onLeave={() => {
              leaveOnlineMatch();
              setIsPlaying(false);
            }}
          />
        )}

      </div>

      {/* Joystick and fire buttons (touch screens only) */}
      {isTouch && isPlaying && !gameOver && !showScoreboard && !dmIntermission && (
        <TouchControls online={multiplayerMode === true} />
      )}

      {/* Your health — compact bar, bottom centre */}
      {isPlaying && (
        <div
          className="tank-health"
          style={{
            position: "absolute",
            bottom: "20px",
            left: "50%",
            transform: "translateX(-50%)",
            zIndex: 20,
            display: "flex",
            alignItems: "center",
            gap: "8px",
            pointerEvents: "none",
            textShadow: "0 1px 2px rgba(0,0,0,0.8)",
            background: "rgba(0,0,0,0.45)",
            padding: "6px 10px",
            borderRadius: "8px",
          }}
        >
          <span
            style={{
              color: "white",
              fontSize: "15px",
              fontWeight: 700,
              fontVariantNumeric: "tabular-nums",
              minWidth: "3ch",
              textAlign: "right",
            }}
          >
            {Math.max(0, Math.round(playerHealth))}
          </span>
          <div
            style={{
              width: "220px",
              height: "6px",
              background: "rgba(0,0,0,0.45)",
              borderRadius: "3px",
              overflow: "hidden",
            }}
          >
            <div
              style={{
                width: `${Math.max(0, Math.min(100, playerHealth))}%`,
                height: "100%",
                background: getHealthColor(playerHealth),
                transition: "width 0.3s ease",
              }}
            />
          </div>
        </div>
      )}

      {/* Deathmatch score — same spot as the boss bar */}
      {isPlaying && dmState && (
        <DeathmatchScoreBar
          dm={dmState}
          players={stateChannel.players}
          presence={room.players}
          selfAnonId={anonId}
        />
      )}

      {/* Boss / enemy health — slim bar, top centre. Online it waits for the
          real boss, so it doesn't sit at full HP while the server wakes. */}
      {isPlaying && (!multiplayerMode || remoteBossState) && (() => {
        // In multiplayer mode the bar mirrors the authoritative boss HP from
        // the backend broadcast. Falls back to the local enemy HP otherwise.
        const max = multiplayerMode
          ? remoteBossState?.max ?? 2500
          : 1000;
        const current = multiplayerMode
          ? remoteBossState?.hp ?? max
          : enemyHealth;
        const pct = Math.max(0, Math.min(100, (current / max) * 100));
        return (
          <div
            className="tank-enemy-health"
            style={{
              position: "absolute",
              top: "18px",
              left: "50%",
              transform: "translateX(-50%)",
              zIndex: 20,
              width: "min(360px, 50vw)",
              pointerEvents: "none",
              textShadow: "0 1px 2px rgba(0,0,0,0.8)",
              background: "rgba(0,0,0,0.45)",
              padding: "6px 10px",
              borderRadius: "8px",
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                color: "white",
                fontSize: "12px",
                fontWeight: 700,
                letterSpacing: "0.08em",
                marginBottom: "4px",
              }}
            >
              <span>{multiplayerMode ? "BOSS" : "ENEMY"}</span>
              <span style={{ fontVariantNumeric: "tabular-nums", opacity: 0.8 }}>
                {Math.max(0, Math.round(current))}
              </span>
            </div>
            <div
              style={{
                height: "5px",
                background: "rgba(0,0,0,0.45)",
                borderRadius: "3px",
                overflow: "hidden",
              }}
            >
              <div
                style={{
                  width: `${pct}%`,
                  height: "100%",
                  background: "#e5484d",
                  transition: "width 0.3s ease",
                }}
              />
            </div>
          </div>
        );
      })()}

      {/* Game Over Screen - Show when game over */}
      {isPlaying && gameOver && (
        <div
          style={{
            position: "absolute",
            inset: 0,
            zIndex: 50,
            background: "rgba(0,0,0,0.8)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            backdropFilter: "blur(5px)",
          }}
        >
          <div
            style={{
              textAlign: "center",
              color: "white",
              width: "min(420px, 92vw)",
              padding: "clamp(1.25rem, 5vw, 2rem)",
              background: "rgba(15,15,15,0.95)",
              borderRadius: "14px",
              border: "1px solid rgba(255,255,255,0.18)",
              boxShadow: "0 30px 80px rgba(0,0,0,0.6)",
            }}
          >
            <h2
              style={{
                margin: "0 0 0.5rem",
                fontSize: "clamp(1.8rem, 8vw, 2.4rem)",
                fontWeight: 800,
                color: gameOver === "player" ? "#ffcc33" : "#ffffff",
              }}
            >
              {gameOver === "player" ? "Victory" : "Defeated"}
            </h2>
            <p style={{ fontSize: "1rem", margin: "0 0 1.5rem", opacity: 0.85 }}>
              {gameOver === "player"
                ? "You destroyed the enemy tank."
                : "Your tank was destroyed."}
            </p>
            <div
              style={{ display: "flex", gap: "0.6rem", justifyContent: "center", flexWrap: "wrap" }}
            >
              <button className="tank-btn tank-btn-primary" onClick={handleRestart}>
                Play again
              </button>
              <button
                className="tank-btn tank-btn-secondary"
                onClick={() => {
                  setIsPlaying(false);
                  setGameKey((prev) => prev + 1); // Force remount to stop sounds
                }}
              >
                Exit
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Large Countdown Display */}
      {isPlaying && showCountdown && countdownValue > 0 && (
        <div
          style={{
            position: "absolute",
            inset: 0,
            zIndex: 100,
            // Text only: the exit button and touch controls below stay usable.
            pointerEvents: "none",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <div
            style={{
              textAlign: "center",
              color: "#ff0000",
              fontSize: "8rem",
              fontWeight: "900",
              textShadow: "0 0 20px #ff0000, 0 0 40px #ff0000",
              animation: "countdown-pulse 1s infinite",
            }}
          >
            {countdownValue}
          </div>
          <div
            style={{
              position: "absolute",
              bottom: "30%",
              fontSize: "2rem",
              color: "#ffffff",
              fontWeight: "bold",
              textShadow: "2px 2px 4px rgba(0,0,0,0.8)",
            }}
          >
            BATTLE STARTS IN
          </div>
        </div>
      )}

      {/* Key hints — one faint line, bottom right */}
      {isPlaying && !gameOver && !showControls && (
        <div
          className="tank-key-hints"
          style={{
            position: "absolute",
            bottom: "16px",
            right: "16px",
            zIndex: 20,
            color: "rgba(255,255,255,0.85)",
            fontSize: "12px",
            background: "rgba(0,0,0,0.45)",
            padding: "4px 10px",
            borderRadius: "8px",
            textShadow: "0 1px 2px rgba(0,0,0,0.8)",
            pointerEvents: "none",
            whiteSpace: "nowrap",
          }}
        >
          {multiplayerMode
            ? "T chat · V talk · Tab squad · H help · Esc exit"
            : "H help · Esc exit"}
        </div>
      )}

      {/* Full controls card — toggled with H */}
      {isPlaying && !gameOver && showControls && (
        <HelpCard
          title="Controls"
          onClose={() => setShowControls(false)}
          style={{ bottom: "16px", right: "16px" }}
          rows={[
            ["W A S D", "Move"],
            ["Left click / Enter", "Cannon"],
            ["Space", "Machine gun"],
            ["Mouse · Scroll", "Look · Zoom"],
            ["B / Right click", "Rear view"],
            ...(multiplayerMode
              ? [
                  ["T", "Chat"],
                  ["V (hold)", "Talk"],
                  ["Tab (hold)", "Squad"],
                ]
              : []),
            ["H", "Hide help"],
            ["Esc", "Exit"],
          ]}
        />
      )}

      {/* Touch screens: "?" opens a short card about the on-screen controls */}
      {isTouch && isPlaying && !gameOver && (
        <>
          <button
            type="button"
            className="tank-help-btn"
            aria-label="Help: touch controls"
            aria-expanded={showTouchHelp}
            onClick={() => setShowTouchHelp((v) => !v)}
          >
            ?
          </button>
          {showTouchHelp && (
            <HelpCard
              title="Touch controls"
              onClose={() => setShowTouchHelp(false)}
              style={{ top: "150px", left: "50%", transform: "translateX(-50%)", width: "min(340px, 92vw)" }}
              rows={[
                ["Left side", "Touch and drag to drive"],
                ["Cannon", "Hold to fire the cannon"],
                ["MG", "Hold to fire the machine gun"],
                ["Rear", "Hold to look behind"],
                ...(multiplayerMode
                  ? [
                      ["Chat", "Open the chat box"],
                      ["Talk", "Hold to talk"],
                      ["Squad", "Hold to see the squad"],
                    ]
                  : []),
              ]}
            />
          )}
        </>
      )}

      {/* Enhanced Scroll Indicator - Only show when not playing */}
      {!isPlaying && (
        <div
          style={{
            position: "absolute",
            bottom: "20px",
            left: "50%",
            transform: "translateX(-50%)",
            zIndex: 20,
            color: "rgba(255,255,255,0.8)",
            textShadow: "0 1px 3px rgba(0,0,0,0.85)",
            textAlign: "center",
            animation: "bounce 2s infinite",
            background: showScrollHint
              ? "rgba(255,255,255,0.1)"
              : "transparent",
            padding: showScrollHint ? "1rem" : "0",
            borderRadius: "10px",
            backdropFilter: showScrollHint ? "blur(10px)" : "none",
            transition: "all 0.3s ease",
          }}
        >
          <div style={{ fontSize: "14px", marginBottom: "4px" }}>
            {showScrollHint ? "Keep scrolling to see more!" : "Scroll Down"}
          </div>
          <div style={{ fontSize: "24px" }}>↓</div>
        </div>
      )}

      {/* Exit — small, faint, top right (Esc does the same) */}
      {isPlaying && (
        <button
          onClick={() => setIsPlaying(false)}
          title="Exit game (Esc)"
          aria-label="Exit game"
          className="tank-exit"
          style={{
            position: "absolute",
            top: "14px",
            right: "16px",
            zIndex: 20,
            width: "28px",
            height: "28px",
            borderRadius: "50%",
            background: "rgba(0,0,0,0.35)",
            color: "rgba(255,255,255,0.8)",
            border: "none",
            cursor: "pointer",
            fontSize: "14px",
            lineHeight: "28px",
            padding: 0,
          }}
        >
          ✕
        </button>
      )}

      <style>{`
        body[data-tank-game="on"] .floating-chatbot {
          display: none !important;
        }
        .tank-menu-btn {
          width: min(210px, 80vw);
          padding: 1rem 1rem;
          font-size: 1.1rem;
          font-weight: 600;
          color: #fff;
          background: rgba(255,255,255,0.12);
          border: 2px solid rgba(255,255,255,0.55);
          border-radius: 12px;
          cursor: pointer;
          transition: background 0.2s ease, transform 0.2s ease;
          text-shadow: inherit;
        }
        .tank-menu-btn:hover:not(:disabled),
        .tank-menu-btn:focus-visible:not(:disabled) {
          background: rgba(255,255,255,0.25);
          transform: scale(1.04);
        }
        .tank-menu-btn:focus-visible {
          outline: 2px solid #5ab0ff;
          outline-offset: 3px;
        }
        .tank-menu-btn:disabled {
          cursor: not-allowed;
          color: rgba(255,255,255,0.6);
          border-color: rgba(255,255,255,0.25);
          background: rgba(255,255,255,0.05);
        }
        .tank-btn {
          padding: 0.8rem 1.6rem;
          min-height: 44px;
          font-size: 1rem;
          font-weight: 700;
          color: #fff;
          border-radius: 8px;
          cursor: pointer;
        }
        .tank-btn-primary {
          border: none;
          background: linear-gradient(135deg, #e60012 0%, #8a000a 100%);
        }
        .tank-btn-secondary {
          background: transparent;
          border: 1px solid rgba(255,255,255,0.35);
        }
        .tank-btn-primary:hover,
        .tank-btn-primary:focus-visible { filter: brightness(1.15); }
        .tank-btn-secondary:hover,
        .tank-btn-secondary:focus-visible { background: rgba(255,255,255,0.1); }
        .tank-btn:focus-visible,
        .tank-help-close:focus-visible,
        .tank-help-btn:focus-visible,
        .tank-exit:focus-visible {
          outline: 2px solid #5ab0ff;
          outline-offset: 2px;
        }
        .tank-help-close {
          width: 32px;
          height: 32px;
          border-radius: 50%;
          border: none;
          background: rgba(255,255,255,0.1);
          color: #fff;
          font-size: 20px;
          line-height: 1;
          cursor: pointer;
          padding: 0;
        }
        .tank-help-close:hover { background: rgba(255,255,255,0.22); }
        .tank-help-btn {
          position: absolute;
          top: 66px;
          right: 16px;
          z-index: 20;
          width: 44px;
          height: 44px;
          border-radius: 50%;
          border: 1px solid rgba(255,255,255,0.35);
          background: rgba(0,0,0,0.45);
          color: #fff;
          font-size: 20px;
          font-weight: 700;
          cursor: pointer;
          padding: 0;
        }
        .tank-exit:hover { background: rgba(229,72,77,0.9) !important; }
        @keyframes bounce {
          0%, 20%, 50%, 80%, 100% {
            transform: translateX(-50%) translateY(0);
          }
          40% {
            transform: translateX(-50%) translateY(-10px);
          }
          60% {
            transform: translateX(-50%) translateY(-5px);
          }
        }
      `}</style>
    </section>
  );
};

export default NorthKorea;
