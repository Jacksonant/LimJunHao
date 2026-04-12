'use client';

import { OrbitControls } from "@react-three/drei";
import { Canvas } from "@react-three/fiber";
import React, { useEffect, useRef, useState } from "react";
import { useLoading } from "../contexts/LoadingContext";
import NorthKoreaModel from "./three/NorthKoreaModel";
import Minimap from "./three/Minimap";
import LobbyOverlay from "./multiplayer/LobbyOverlay";
import PlayerHUD from "./multiplayer/PlayerHUD";
import ChatPanel from "./multiplayer/ChatPanel";
import VoicePanel from "./multiplayer/VoicePanel";
import KillFeed from "./multiplayer/KillFeed";
import DeathOverlay from "./multiplayer/DeathOverlay";
import MatchEndStats from "./multiplayer/MatchEndStats";
import { useRoom } from "../lib/multiplayer/useRoom";
import { useStateChannel } from "../lib/multiplayer/useStateChannel";
import { useChat } from "../lib/multiplayer/useChat";
import { useVoice } from "../lib/multiplayer/useVoice";
import { getAnonId } from "../lib/anonId";
import type { NetKill, NetProjectile, TankId } from "../lib/multiplayer/types";
import * as THREE from "three";

interface WindowWithWebkitAudioContext extends Window {
  webkitAudioContext?: typeof AudioContext;
}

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
  const [showControls, setShowControls] = useState(true);

  // Multiplayer (Phase 2): LobbyOverlay → presence channel → state channel.
  // The local AI EnemyTank is replaced by a server-authoritative boss whose
  // state is broadcast from backend/boss_loop.py at 5Hz. Player tanks
  // broadcast their own state at 10Hz and render each other via RemoteTank.
  const [lobbyComplete, setLobbyComplete] = useState(false);
  const [selfTankId, setSelfTankId] = useState<TankId>("dprk");
  // null = mode not chosen yet, false = offline, true = online
  const [multiplayerMode, setMultiplayerMode] = useState<boolean | null>(null);
  const room = useRoom();
  const anonId = typeof window !== "undefined" ? getAnonId() : "";

  // Inbound projectile queue drained by NorthKoreaModel each frame. Kept
  // off React state to avoid re-render churn at machine-gun cadence (~40Hz).
  const incomingProjectilesRef = useRef<NetProjectile[]>([]);

  // Pending heal queue: parent pushes +N when backend confirms a pickup,
  // NorthKoreaModel drains it inside useFrame and applies to playerHealth.
  // Ref instead of state so we don't trigger re-renders for heals.
  const pendingHealRef = useRef<number>(0);

  // Preload SFX once so they can play instantly on event receipt.
  const remoteShellAudioRef = useRef<HTMLAudioElement | null>(null);
  const remoteBulletAudioRef = useRef<HTMLAudioElement | null>(null);
  const pickupAudioRef = useRef<HTMLAudioElement | null>(null);
  useEffect(() => {
    remoteShellAudioRef.current = new Audio("/assets/audio/shell-firing.mp3");
    remoteShellAudioRef.current.volume = 0.45;
    remoteBulletAudioRef.current = new Audio("/assets/audio/machine-gun-firing.mp3");
    remoteBulletAudioRef.current.volume = 0.25;
    pickupAudioRef.current = new Audio("/assets/audio/item-pickup.mp3");
    pickupAudioRef.current.volume = 0.7;
  }, []);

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
  const remoteBossState = stateChannel.boss;
  const showScoreboard = !!remoteBossState && remoteBossState.hp <= 0;

  // Latest server-authoritative view of the local player (hp, alive, kills,
  // deaths). NorthKoreaModel reconciles local HP to this on every change.
  const serverSelfState = stateChannel.players.find((p) => p.id === anonId) ?? null;

  // Phase 4: text chat. Identity comes from the room presence self entry
  // (set by useRoom on join). Falls back to "Anon" before joining.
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
  useEffect(() => {
    if (!multiplayerMode || !isPlaying || !anonId || !room.roomId) return;
    const tick = () => {
      const pos = playerPositionRef.current;
      void fetch("/api/player/heartbeat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          room_id: room.roomId,
          anon_id: anonId,
          x: pos.x,
          z: pos.z,
        }),
      }).catch(() => undefined);
    };
    tick();
    const interval = setInterval(tick, 1000);
    return () => clearInterval(interval);
  }, [isPlaying, anonId, room.roomId]);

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
    audio.play();
  };

  const playCrashSound = () => {
    const audio = new Audio("/assets/audio/crash.wav");
    audio.volume = 0.5;
    audio.play();
  };

  const playExplosionSound = () => {
    const audio = new Audio("/assets/audio/explosion.wav");
    audio.play();
  };

  const playSkidSound = () => {
    const audio = new Audio("/assets/audio/skid.wav");
    audio.volume = 0.5;
    audio.play();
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
    if (healthPercent > 75) return "#00ff00"; // Green
    if (healthPercent > 50) return "#ffff00"; // Yellow
    if (healthPercent > 25) return "#ff8800"; // Orange
    if (healthPercent > 10) return "#ff0000"; // Red
    return "#800000"; // Dark red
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

  return (
    <section id="hero" style={{ height: "100vh", position: "relative" }}>
      {/* Mode selection → lobby (online) → play */}
      {multiplayerMode === null && !isPlaying && (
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
          }}
        >
          <div style={{ textAlign: "center", color: "white", maxWidth: 420 }}>
            <h2 style={{ fontSize: "2rem", fontWeight: 700, marginBottom: "0.5rem" }}>
              Tank Battle
            </h2>
            <p style={{ fontSize: "1.1rem", opacity: 0.9, marginBottom: "2rem" }}>
              Select game mode
            </p>

            <div style={{ display: "flex", gap: "1rem", justifyContent: "center" }}>
              {/* Offline */}
              <button
                onClick={() => {
                  setMultiplayerMode(false);
                  setIsPlaying(true);
                }}
                style={{
                  padding: "1rem 2rem",
                  fontSize: "1.1rem",
                  fontWeight: 600,
                  border: "2px solid rgba(255,255,255,0.5)",
                  borderRadius: 12,
                  background: "rgba(255,255,255,0.1)",
                  color: "white",
                  cursor: "pointer",
                  transition: "all 0.2s ease",
                  minWidth: 160,
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.background = "rgba(255,255,255,0.25)";
                  e.currentTarget.style.transform = "scale(1.05)";
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.background = "rgba(255,255,255,0.1)";
                  e.currentTarget.style.transform = "scale(1)";
                }}
              >
                Offline
                <div style={{ fontSize: "0.75rem", opacity: 0.7, marginTop: 4 }}>
                  Single Player vs AI
                </div>
              </button>

              {/* Online (disabled) */}
              <button
                disabled
                style={{
                  padding: "1rem 2rem",
                  fontSize: "1.1rem",
                  fontWeight: 600,
                  border: "2px solid rgba(255,255,255,0.15)",
                  borderRadius: 12,
                  background: "rgba(255,255,255,0.03)",
                  color: "rgba(255,255,255,0.3)",
                  cursor: "not-allowed",
                  minWidth: 160,
                  position: "relative",
                }}
              >
                Online
                <div style={{ fontSize: "0.75rem", opacity: 0.7, marginTop: 4 }}>
                  Coming Soon
                </div>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Multiplayer lobby (online mode only) */}
      {multiplayerMode === true && !lobbyComplete && (
        <LobbyOverlay
          onReady={(opts) => {
            setSelfTankId(opts.tankId);
            setLobbyComplete(true);
            void room.join(opts);
          }}
        />
      )}

      {/* Play button after lobby (online mode only) */}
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
              Click to start
            </p>
          </div>
        </div>
      )}
      <div
        className="absolute inset-0 z-10"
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
            remoteTanksRef={stateChannel.remoteTanksRef}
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
            isActive={isPlaying && !gameOver && !showScoreboard}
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

        {/* Minimap - Fixed within game area */}
        {isPlaying && !gameOver && (
          <div
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              pointerEvents: "none",
              zIndex: 15,
            }}
          >
            <Minimap
              playerPosition={playerPosition}
              enemyPosition={enemyPosition}
              boundaryLimit={48}
            />
          </div>
        )}

        {/* Multiplayer squad HUD */}
        {isPlaying && !gameOver && room.status === "joined" && (
          <PlayerHUD
            players={room.players}
            selfAnonId={room.self?.anonId ?? null}
            serverRoster={stateChannel.players}
          />
        )}

        {/* Phase 4: text chat */}
        {isPlaying && room.status === "joined" && (
          <ChatPanel
            messages={chat.messages}
            selfAnonId={anonId}
            onSend={chat.send}
          />
        )}

        {/* Phase 5: voice chat (push-to-talk on V) */}
        {isPlaying && room.status === "joined" && (
          <VoicePanel voice={voice} bottomOffset={showControls ? 220 : 50} />
        )}

        {/* Kill feed (top-center below boss bar) */}
        {isPlaying && room.status === "joined" && recentKills.length > 0 && (
          <KillFeed
            kills={recentKills}
            players={stateChannel.players}
            selfAnonId={anonId}
          />
        )}

        {/* Death overlay: server says we're dead, show respawn countdown */}
        {isPlaying && serverSelfState && !serverSelfState.alive && !showScoreboard && (
          <DeathOverlay
            lastKill={recentKills.filter((k) => k.victim === anonId).slice(-1)[0] ?? null}
            players={stateChannel.players}
          />
        )}


        {/* Match-end stats screen — shows until backend broadcasts a fresh boss */}
        {isPlaying && showScoreboard && (
          <MatchEndStats
            players={stateChannel.players}
            presence={room.players}
            selfAnonId={anonId}
          />
        )}

        {/* Multiplayer connecting indicator (same right-side spot as PlayerHUD) */}
        {isPlaying && room.status === "connecting" && (
          <div
            style={{
              position: "absolute",
              top: "70px",
              right: "20px",
              zIndex: 22,
              background: "rgba(0,0,0,0.55)",
              border: "1px solid rgba(255,255,255,0.12)",
              borderRadius: "8px",
              padding: "0.5rem 0.75rem",
              color: "#bfe0ff",
              fontSize: "0.75rem",
            }}
          >
            Joining squad…
          </div>
        )}

      </div>

      {/* Player Health Bar - Bottom */}
      {isPlaying && (
        <div
          style={{
            position: "absolute",
            bottom: "20px",
            left: "50%",
            transform: "translateX(-50%)",
            zIndex: 20,
            textAlign: "center",
          }}
        >
          <div
            style={{
              color: getHealthColor(playerHealth),
              fontSize: "14px",
              marginBottom: "4px",
            }}
          >
            Player
          </div>
          <div
            style={{
              width: "300px",
              height: "12px",
              backgroundColor: "rgba(0,0,0,0.7)",
              borderRadius: "6px",
              overflow: "hidden",
              border: "2px solid rgba(0,255,0,0.5)",
            }}
          >
            <div
              style={{
                width: `${playerHealth}%`,
                height: "100%",
                backgroundColor: getHealthColor(playerHealth),
                transition: "all 0.3s ease",
              }}
            />
          </div>
        </div>
      )}

      {/* Enemy / Boss Health Bar - Top */}
      {isPlaying && (() => {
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
            style={{
              position: "absolute",
              top: "20px",
              left: "50%",
              transform: "translateX(-50%)",
              zIndex: 20,
              textAlign: "center",
            }}
          >
            <div
              style={{
                color: getHealthColor(pct),
                fontSize: "14px",
                marginBottom: "4px",
              }}
            >
              {multiplayerMode ? `Boss  ${current} / ${max}` : "Enemy"}
            </div>
            <div
              style={{
                width: "400px",
                height: "12px",
                backgroundColor: "rgba(0,0,0,0.7)",
                borderRadius: "6px",
                overflow: "hidden",
                border: "2px solid rgba(0,255,0,0.5)",
              }}
            >
              <div
                style={{
                  width: `${pct}%`,
                  height: "100%",
                  backgroundColor: getHealthColor(pct),
                  transition: "all 0.3s ease",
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
              padding: "2rem",
              backgroundColor: "rgba(0,0,0,0.7)",
              borderRadius: "10px",
              border: "2px solid rgba(255,255,255,0.3)",
            }}
          >
            <h2
              style={{
                fontSize: "3rem",
                marginBottom: "1rem",
                color: gameOver === "player" ? "#00ff00" : "#ff0000",
              }}
            >
              {gameOver === "player" ? "🎉 VICTORY!" : "💀 DEFEAT!"}
            </h2>
            <p
              style={{ fontSize: "1.5rem", marginBottom: "2rem", opacity: 0.9 }}
            >
              {gameOver === "player"
                ? "You destroyed the enemy tank!"
                : "Your tank was destroyed!"}
            </p>
            <div
              style={{ display: "flex", gap: "1rem", justifyContent: "center" }}
            >
              <button
                onClick={handleRestart}
                style={{
                  padding: "1rem 2rem",
                  fontSize: "1.2rem",
                  backgroundColor: "#00aa00",
                  color: "white",
                  border: "none",
                  borderRadius: "5px",
                  cursor: "pointer",
                  fontWeight: "bold",
                }}
                onMouseEnter={(e) =>
                  (e.currentTarget.style.backgroundColor = "#00cc00")
                }
                onMouseLeave={(e) =>
                  (e.currentTarget.style.backgroundColor = "#00aa00")
                }
              >
                🔄 Play Again
              </button>
              <button
                onClick={() => {
                  setIsPlaying(false);
                  setGameKey((prev) => prev + 1); // Force remount to stop sounds
                }}
                style={{
                  padding: "1rem 2rem",
                  fontSize: "1.2rem",
                  backgroundColor: "#aa0000",
                  color: "white",
                  border: "none",
                  borderRadius: "5px",
                  cursor: "pointer",
                  fontWeight: "bold",
                }}
                onMouseEnter={(e) =>
                  (e.currentTarget.style.backgroundColor = "#cc0000")
                }
                onMouseLeave={(e) =>
                  (e.currentTarget.style.backgroundColor = "#aa0000")
                }
              >
                🚪 Exit Game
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
              animation: "pulse 1s infinite",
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
            🚨 BATTLE STARTS IN 🚨
          </div>
        </div>
      )}

      {/* Control Instructions - Collapsible, click header to toggle */}
      {isPlaying && !gameOver && (
        <div
          style={{
            position: "absolute",
            bottom: "16px",
            right: "16px",
            zIndex: 20,
            backgroundColor: "rgba(0, 0, 0, 0.6)",
            color: "white",
            padding: "8px",
            borderRadius: "4px",
            fontSize: "12px",
            cursor: "pointer",
            userSelect: "none",
          }}
          onClick={() => setShowControls((v) => !v)}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
            <span style={{ fontSize: "10px" }}>{showControls ? "▼" : "▶"}</span>
            <strong>Controls</strong>
          </div>
          {showControls && (
            <div style={{ marginTop: "6px" }}>
              <div>WASD / Arrow Keys: Move</div>
              <div>Enter / Left Click: Fire Cannon</div>
              <div>Space: Machine Gun</div>
              <div>B / Right Click: Rear View</div>
              <div>Mouse: Look Around</div>
              <div>Scroll: Zoom In/Out</div>
              <div>T: Chat</div>
              <div>V: Push-to-Talk</div>
              <div
                style={{
                  marginTop: "4px",
                  borderTop: "1px solid rgba(255,255,255,0.3)",
                  paddingTop: "4px",
                }}
              >
                <strong>ESC: Exit Game</strong>
              </div>
            </div>
          )}
        </div>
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
            color: "white",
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
          <div style={{ fontSize: "14px", marginBottom: "8px" }}>
            {showScrollHint ? "Keep scrolling to see more!" : "Scroll Down"}
          </div>
          <div style={{ fontSize: "24px" }}>↓</div>
        </div>
      )}

      {/* Exit Button - Only show when playing */}
      {isPlaying && (
        <button
          onClick={() => setIsPlaying(false)}
          style={{
            position: "absolute",
            top: "20px",
            right: "20px",
            zIndex: 20,
            background: "rgba(255,0,0,0.8)",
            color: "white",
            border: "none",
            padding: "0.5rem 1rem",
            borderRadius: "5px",
            cursor: "pointer",
            fontSize: "14px",
            fontWeight: "600",
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.background = "rgba(255,0,0,1)";
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.background = "rgba(255,0,0,0.8)";
          }}
        >
          ✕ Exit Game
        </button>
      )}

      <style>{`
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
