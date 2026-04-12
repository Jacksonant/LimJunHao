# NorthKorea Section — Multiplayer Upgrade Plan

Plan for converting the `<NorthKorea />` tank battle from a 1v1 (player vs boss) into a real-time multiplayer co-op boss raid.

## Goals

1. **Multiple players** fight one shared boss in real time. Anonymous users pick a tank, name it, and pick a country. Players can join mid-battle. When the boss dies, the round restarts automatically with everyone still in the room.
2. **Health pickups** spawn around the map.
3. **Two selectable control schemes**: CS-style (FPS) and DOTA-style (RTS click-to-move + abilities).
4. **In-game communication**: text chat first, live voice chat later (Phase 5).
5. Use the existing Supabase project (already wired in `.env.local`).
6. Use the existing Python backend (`backend/`) to host the authoritative boss — no host election among clients.

---

## Current state

- [app/components/NorthKorea.tsx](app/components/NorthKorea.tsx) — wrapper, owns audio + UI overlays + restart
- [app/components/three/NorthKoreaModel.tsx](app/components/three/NorthKoreaModel.tsx) — game loop (`useFrame`), local state for player + 1 enemy + projectiles
- [app/components/three/PlayerTank.tsx](app/components/three/PlayerTank.tsx) — 100 HP, WASD/Enter/Space controls, tank mesh built in code
- [app/components/three/EnemyTank.tsx](app/components/three/EnemyTank.tsx) — 1000 HP boss AI
- Stack: Next.js 16 + React 19 + React Three Fiber + TypeScript
- `@supabase/supabase-js@2.93.3` already installed; env keys present but **no realtime, no auth, no shared client lib yet**
- Python FastAPI backend at `backend/main.py`, deployed on **Render free plan** (sleeps after 15 min idle)

---

## Architecture overview

**Client-authoritative for players, backend-authoritative for the boss.**

- Each player owns their own tank's position/rotation/HP and broadcasts it via Supabase Realtime. Others interpolate.
- The **boss runs on the Python backend** as a persistent `asyncio` loop. It subscribes to Supabase Realtime, reads player positions + incoming damage events, runs AI, and broadcasts its own state. No host election, no client-side boss logic.
- Shared state over **Supabase Realtime** channels; persistent state (rooms, players, chat scrollback) in Supabase Postgres.

### Why boss on the backend

- Single source of truth — no host election, no "host disconnected" edge cases.
- Damage arbitration is trivial: backend reads `dmg` events targeting `boss` and decrements its own HP.
- Survives any individual player leaving mid-fight.

### Render free-plan cold-start handling

- Backend sleeps after 15 min idle. Boss loop dies with it.
- **Wake flow**: LobbyOverlay first fetches `/api/boss/health` (Next.js proxy → backend `/health`). Shows a "Waking the boss… (up to 60s)" spinner until 200 OK. Then joins the realtime room.
- Backend FastAPI `lifespan` starts the boss loop task on boot — once `/health` responds, the boss is already broadcasting.
- **Keep-warm**: while the section is visible, players ping `/health` every 10 min. No external cron needed; when nobody is on the site we want the backend to sleep (cost-free).
- On cold-start, boss HP resets to 2500. We don't persist mid-battle HP across sleeps — only acceptable because sleep only happens when nobody is playing.

### Realtime channels (per room)

| Channel | Type | Purpose | Rate |
|---|---|---|---|
| `room:{id}:state` | broadcast | tank pos/rot/turret/health, projectile spawns, pickup events, boss state, damage events | ~15 Hz per-client, throttled |
| `room:{id}:presence` | presence | who's in the room, tank choice, country, name | on join/leave |
| `room:{id}:chat` | broadcast | text chat messages | event-driven |
| `room:{id}:signal` | broadcast | WebRTC signalling (Phase 5 only) | event-driven |

### Boss HP rule

- **Fixed 2500 HP, regardless of player count.** More players = boss dies faster (the reward for teamwork).
- **Do NOT add HP on join.** If balance becomes a problem, tune boss *difficulty* (fire rate, simultaneous targets, enrage at <30% HP) — not HP. Post-launch tuning, not architecture.

### Anonymous identity

- UUID generated once per browser in `localStorage`. No auth, no login.
- Name + country + tank + control scheme chosen in the lobby overlay.

---

## Database schema

```sql
-- one active battle room
create table game_rooms (
  id uuid primary key default gen_random_uuid(),
  status text check (status in ('lobby','countdown','active','ended')) default 'lobby',
  boss_health int default 2500,
  boss_max_health int default 2500,
  created_at timestamptz default now(),
  ended_at timestamptz
);

-- per-game player record (for end-of-match leaderboard)
create table game_players (
  id uuid primary key default gen_random_uuid(),
  room_id uuid references game_rooms(id) on delete cascade,
  anon_id text not null,
  name text not null,
  country text not null,
  tank_model text not null,       -- 'dprk' | 'usa' | 'russia' | 'china' | 'germany'
  control_scheme text not null,   -- 'cs' | 'dota'
  damage_dealt int default 0,
  kills int default 0,
  deaths int default 0,
  joined_at timestamptz default now()
);

-- chat scrollback (last ~50 messages per room)
create table game_chat (
  id bigserial primary key,
  room_id uuid references game_rooms(id) on delete cascade,
  anon_id text,
  name text,
  message text,
  created_at timestamptz default now()
);
```

- Enable Supabase Realtime on all three tables.
- RLS: `anon` role can `select` + `insert` on all three (anonymous play, no secrets).
- Index `game_chat(room_id, created_at desc)` for fast scrollback reads.

---

## Network message shapes

`app/lib/multiplayer/types.ts`:

```ts
// 15Hz throttled per player
type NetTankUpdate = {
  t: 'tank';
  id: string;                      // anonId
  p: [number, number, number];     // position
  r: number;                       // hull rotation
  tr: number;                      // turret rotation
  hp: number;
  moving: boolean;
};

type NetProjectile = {
  t: 'shoot';
  id: string;                      // owner anonId
  kind: 'shell' | 'bullet' | 'grenade' | 'ulti';
  p: [number, number, number];
  v: [number, number, number];
};

type NetDamage = {
  t: 'dmg';
  from: string;                    // attacker anonId
  to: string | 'boss';
  amount: number;
};

type NetPickupSpawn = { t: 'pks'; id: string; p: [number, number, number] };
type NetPickupTake  = { t: 'pkt'; id: string; by: string };

type NetBoss = {
  t: 'boss';
  hp: number;
  max: number;
  p: [number, number, number];
  r: number;
};

type NetMatchEnd = {
  t: 'end';
  killedBy: string;
  scores: Array<{ anonId: string; name: string; damage: number }>;
};
```

### Damage model

- Player→player and player→boss: attacker broadcasts `dmg`, victim trusts it. No anti-cheat (this is a portfolio site, not competitive).
- Player→boss damage is consumed by the backend boss loop, which decrements its own HP and re-broadcasts the new boss state.
- Boss→player damage is broadcast by the backend, victim trusts and applies.

### Interpolation

`RemoteTank` keeps a 100 ms render-delay buffer and lerps position/rotation between the last two received updates. Prevents jitter from 15 Hz broadcasts.

---

## Tank catalog

The original North Korea tank **stays as a first-class option** (default selection in the lobby). 4 new GLB models are added for other countries.

```ts
// app/lib/multiplayer/tankCatalog.ts
[
  { id:'dprk',    label:'North Korea', model: null /* in-code mesh */,                tint:'#6b7a3a' }, // original
  { id:'usa',     label:'USA',         model:'/assets/models/tanks/tank_01.glb',      tint:'#3a5fcd' },
  { id:'russia',  label:'Russia',      model:'/assets/models/tanks/tank_02.glb',      tint:'#b33'    },
  { id:'china',   label:'China',       model:'/assets/models/tanks/tank_03.glb',      tint:'#e6b800' },
  { id:'germany', label:'Germany',     model:'/assets/models/tanks/tank_04.glb',      tint:'#444'    },
]
```

### Model sources (all CC0 / free for commercial use)

- **[Quaternius Animated Tanks Pack](https://quaternius.com/packs/animatedtanks.html)** — primary source. 4 distinct animated tank models, CC0, turret + tracks rigged. Ships as FBX/OBJ/Blend — convert to GLB via Blender export or [gltf.report](https://gltf.report).
- **[Kenney Tanks](https://kenney.nl/assets/tanks)** — CC0 fallback if Quaternius style clashes.
- **[Poly Pizza](https://poly.pizza/)** — searchable pool for extras.
- **[MrEliptik free stylized tank (GLTF)](https://mreliptik.itch.io/free-lowpoly-tank-3d-model)** — already GLTF, drop-in baseline.

Add `public/assets/models/tanks/CREDITS.md` documenting origin per file.

### Refactor approach — keep the original tank as a first-class citizen

- Extract the current in-code tank visuals from [PlayerTank.tsx](app/components/three/PlayerTank.tsx) into a new `PlayerTankMesh.tsx` — pure visual, no input logic.
- New `GLBTankMesh.tsx` loads a `.glb` via drei `useGLTF` and exposes the **same `{ hullRef, turretRef, barrelRef }` interface** so game logic is mesh-agnostic.
- `PlayerTank.tsx` becomes the **controller** (input, movement, shooting). It picks the mesh based on `tankId`:

  ```tsx
  {tankId === 'dprk'
    ? <PlayerTankMesh  ref={meshRefs} tint={tint} />
    : <GLBTankMesh     ref={meshRefs} tint={tint} modelUrl={modelUrl} />}
  ```

- Same pattern for a new `RemoteTank.tsx`.
- **DPRK stays the default** in the lobby — it's the flagship for the section and a known-good reference while we wire up the GLB pipeline.
- Hull-tint is applied via material override keyed off `tint` in the catalog so two players picking the same country are still visually distinguishable.
- Minimap dots coloured from the same `tint`.
- `useGLTF.preload(modelUrl)` called in the lobby so there's no pop-in on join.

---

## New file layout

```
app/
  lib/
    supabaseClient.ts              # shared singleton client
    anonId.ts                      # localStorage UUID
    multiplayer/
      types.ts                     # NetTank, NetProjectile, NetPickup, RoomState
      tankCatalog.ts               # tank id → model path + tint
      useRoom.ts                   # join/leave, presence
      useNetState.ts               # throttled broadcast + receive of tank state
      useChat.ts                   # chat send/recv
      useVoice.ts                  # WebRTC voice (Phase 5)
  api/
    boss/
      health/route.ts              # Next.js proxy → backend /health (wake + keepalive)
  components/
    multiplayer/
      LobbyOverlay.tsx             # tank + name + country + control scheme picker
      PlayerHUD.tsx                # health bars for all players + boss
      Scoreboard.tsx               # damage/kills, end-of-match
      ChatPanel.tsx                # bottom-left, T to open
      VoicePanel.tsx               # mic toggle, speaking indicators (Phase 5)
    three/
      PlayerTankMesh.tsx           # original in-code tank visuals (extracted)
      GLBTankMesh.tsx              # drei useGLTF loader with shared mesh interface
      RemoteTank.tsx               # interpolated other-player tank
      RemoteBoss.tsx               # renders boss from backend broadcasts
      HealthPickup.tsx             # floating rotating cross

backend/
  boss_loop.py                     # asyncio boss AI, Supabase realtime client
  main.py                          # add lifespan hook to start boss_loop + /health route

public/
  assets/
    models/
      tanks/
        tank_01.glb                # USA (from Quaternius)
        tank_02.glb                # Russia
        tank_03.glb                # China
        tank_04.glb                # Germany
        CREDITS.md
```

---

## UI changes in NorthKorea.tsx

- Replace local `playerHealth` / `enemyHealth` state with `roomState` from `useRoom()`
- Delete `handleRestart()` — match restart is driven by the backend broadcasting `match_ended` followed by a fresh boss state
- New overlays:
  - **LobbyOverlay** (pre-join): name, country, tank, control scheme. Shows "Waking the boss…" during cold-start.
  - **PlayerHUD** top-left: list of all players with HP bars + country flag
  - **BossHealthBar** top-center, bound to `roomState.boss.hp`
  - **ChatPanel** bottom-left (toggle with T)
  - **VoicePanel** bottom-right (Phase 5)
  - **Scoreboard** modal on match end (8s before next round)
- [Minimap.tsx](app/components/three/Minimap.tsx): render all players as tinted dots + boss as red square + pickups as green +

---

## Feature details

### Feature 1 — Multiplayer + lobby + mid-fight join

- LobbyOverlay replaces current "Click to play" CTA in [NorthKorea.tsx](app/components/NorthKorea.tsx)
- Inputs: Name, Country dropdown (with flag), Tank model (default **DPRK**), Control scheme
- Shows current room: # players alive, boss HP %, "Join battle in progress" button
- On submit: insert into `game_players`, join presence + state + chat channels, spawn at a random edge of the map
- **Mid-fight join**: new player appears immediately, no countdown reset. Boss HP does NOT scale.
- **Restart on boss death**:
  1. Backend detects `boss.hp ≤ 0`
  2. Backend broadcasts `match_ended` with scores
  3. Clients show Scoreboard for 8s
  4. Backend resets boss HP to 2500, broadcasts new `NetBoss`
  5. All clients still in the presence channel respawn at random edges

### Feature 2 — Health pickups

- New `HealthPickup` mesh: rotating green cross, +25 HP, glow
- **Spawn**: backend spawns one every 15s at random valid position within `BOUNDARY_LIMIT=48`, not overlapping a tank. Broadcasts `NetPickupSpawn`. Max 5 active at once.
- **Consume**: any player within 1.5 units broadcasts `NetPickupTake`. Backend arbitrates duplicates by timestamp (first wins). Consumer applies +25 to own HP locally and re-broadcasts `NetTankUpdate`.
- Pickup SFX generated via Web Audio (no new asset file required).

### Feature 3 — CS / DOTA control schemes

Selectable in lobby, stored in `game_players.control_scheme`. Implemented as a strategy in [PlayerTank.tsx](app/components/three/PlayerTank.tsx) via `controlScheme: 'cs' | 'dota'` prop.

**CS-style (FPS):**
- WASD move, mouse aim turret (via drei `PointerLockControls`, replacing current OrbitControls)
- Left-click: machine gun
- Right-click: cannon
- R: reload (cooldown reset visual)
- Shift: sprint
- G: grenade (AoE shell)

**DOTA-style (RTS click-to-move):**
- Right-click ground: move-to (tweened in `useFrame`)
- Right-click enemy/boss: attack-move (auto-fire when in range)
- Q: cannon volley (3-shell fan)
- W: smoke screen — untargetable for 3s
- E: ramming dash
- R: ultimate — airstrike (backend spawns 5 shells from sky above targeted location)
- Ability bar bottom-center with cooldowns

The existing WASD code becomes the `cs` branch. `dota` adds a ground-plane click handler and an ability bar component.

### Feature 4 — Chat (Phase 4) + Voice (Phase 5)

**Text chat:**
- `ChatPanel` toggled with T (or always-visible bottom-left, fades after 5s idle)
- `useChat()` → `supabase.channel('room:{id}:chat').send({event:'msg', payload:{name, country, text, ts}})`
- Persist to `game_chat` table for scrollback; initial `select` of last 50 on join
- Floating chat bubbles above tanks for 4s via drei `<Html>`

**Voice chat (Phase 5 only):**
- **WebRTC mesh** — each pair of players opens an `RTCPeerConnection`, signalling via `room:{id}:signal` broadcast channel
- Mesh is fine up to ~6 players. Beyond that, switch to LiveKit/Daily (out of scope).
- `useVoice()` exposes `{ micOn, toggle, peers: { anonId: { speaking, volume } } }`
- VoicePanel: mic on/off button + list of players with green ring when speaking (volume threshold on local analyser)
- **Push-to-talk on V** by default, toggle in settings
- Requires HTTPS — already have certs in `certificates/`

---

## Build order

Ship each phase fully before starting the next.

### Phase 1 — Foundation

1. Supabase SQL migration: `game_rooms`, `game_players`, `game_chat` + RLS + enable Realtime
2. `app/lib/supabaseClient.ts` + `app/lib/anonId.ts`
3. `backend/boss_loop.py` + FastAPI `lifespan` wiring + `/health` endpoint
4. `app/api/boss/health/route.ts` proxy + wake-up flow
5. Download + convert Quaternius tanks → `public/assets/models/tanks/*.glb`
6. `app/lib/multiplayer/tankCatalog.ts`
7. Extract `PlayerTankMesh.tsx` from existing [PlayerTank.tsx](app/components/three/PlayerTank.tsx); add `GLBTankMesh.tsx`
8. LobbyOverlay with name/country/tank/control scheme (DPRK default, control scheme stored in state only for now)
9. `useRoom()` with presence + join/leave (no host election)
10. Refactor [NorthKoreaModel.tsx](app/components/three/NorthKoreaModel.tsx): delete local enemy, add `<RemoteBoss>` driven from backend broadcasts

### Phase 2 — Multiple players visible

11. `RemoteTank.tsx` with 100 ms interpolation buffer
12. `useNetState()` 15 Hz broadcast loop (throttled inside `useFrame`)
13. PlayerHUD with all players + fixed boss bar
14. Mid-fight join (appear immediately, no scaling)
15. Match-end → Scoreboard (8s) → backend resets boss → new round starts automatically

### Phase 3 — Pickups + new controls

16. `HealthPickup.tsx` + backend spawner + consume arbitration
17. Refactor [PlayerTank.tsx](app/components/three/PlayerTank.tsx) to accept `controlScheme` prop; move existing WASD into `cs` branch
18. Implement CS branch: `PointerLockControls` for aim, left-click MG, right-click cannon, G grenade, Shift sprint, R reload
19. Implement DOTA branch: ground click-to-move, attack-move, Q/W/E/R abilities + ability bar
20. Wire control scheme from lobby selection

### Phase 4 — Text chat

21. `ChatPanel.tsx` + `useChat()` hook
22. Persistence to `game_chat` + last-50 scrollback on join
23. Over-tank chat bubbles via drei `<Html>`

### Phase 5 — Voice chat + polish

24. `useVoice()` + WebRTC mesh via `room:{id}:signal`
25. `VoicePanel.tsx` + push-to-talk on V + speaking indicators
26. Death/respawn animation (currently just a game-over screen)
27. Pickup SFX, damage-taken SFX, voice indicator ring
28. Matchmaking: auto-join the open room, spin up a new one only if full (cap 8 players)

---

## Open tuning knobs (decide during playtest, not now)

- Boss HP (start 2500)
- Pickup spawn interval (start 15s) and max active (start 5)
- Pickup heal amount (start +25)
- Broadcast rate (start 15 Hz, cap at 20)
- Interpolation buffer (start 100 ms)
- Player cap per room (start 8)

---

## Risks and mitigations

| Risk | Mitigation |
|---|---|
| Render free-tier cold start makes first-visit feel broken | "Waking the boss…" overlay with clear progress; keep-warm ping every 10 min while section visible |
| GLB tank turret pivots differ from in-code tank | `GLBTankMesh` normalises to a shared `{hullRef, turretRef, barrelRef}` interface; fall back to DPRK if a model breaks; DPRK stays default |
| Supabase Realtime message rate limits | Throttle broadcasts to 15 Hz per client; batch tank updates into a single payload |
| Free-tier Supabase bandwidth | Pickup/projectile events only on spawn/consume, not per-frame; positions are the only continuous stream |
| WebRTC mesh degrades beyond 6 players | Cap voice room at 6; over that, voice disables and text-only |
| Boss drifts out of sync when backend redeploys mid-fight | Acceptable — rare, and boss state resets on reconnect. Show a brief "boss reset" toast. |
