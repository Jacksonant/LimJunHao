"""
Minimal Supabase Realtime client for Phoenix vsn=2.0.0 array protocol.

We use this instead of `realtime-py` 2.28 because that library:
- Builds the WebSocket URL without `vsn=`, so the server's default protocol
  is ambiguous and joins time out silently.
- Only encodes the legacy v1.0.0 message format (JSON object), which the
  current Supabase Realtime servers no longer reply to.

This file implements just enough of the Phoenix v2 client to:
- Connect to wss://...?apikey=KEY&vsn=2.0.0
- Join one or more channels (with optional config)
- Forward incoming `broadcast` events to per-channel callbacks
- Send periodic heartbeats so the server doesn't drop the socket

Wire format reference (Phoenix vsn=2.0.0):
    [join_ref, ref, topic, event, payload]

We never need to PUBLISH from this client — that's done via the REST
broadcast API in BossLoop._broadcast_batch. Subscribe-only is enough.
"""

from __future__ import annotations

import asyncio
import json
import logging
from typing import Any, Awaitable, Callable, Dict, List, Optional, Tuple

import websockets

logger = logging.getLogger("northkorea.realtime")

HEARTBEAT_INTERVAL_SEC = 25.0
RECONNECT_DELAY_SEC = 2.0
JOIN_TIMEOUT_SEC = 10.0

# Type alias for the broadcast callback. Receives (event_name, payload_dict).
BroadcastCallback = Callable[[str, Dict[str, Any]], None]


class RealtimeChannel:
    """One subscription to a Phoenix realtime topic."""

    def __init__(self, client: "RealtimeClient", topic: str) -> None:
        self.client = client
        # Phoenix prefixes user topics with `realtime:` for Supabase Realtime.
        self.topic = topic if topic.startswith("realtime:") else f"realtime:{topic}"
        self._broadcast_callbacks: List[Tuple[str, BroadcastCallback]] = []
        self._joined = False
        self._join_ref: Optional[str] = None

    def on_broadcast(self, event: str, callback: BroadcastCallback) -> "RealtimeChannel":
        """Register a callback for a specific broadcast event name."""
        self._broadcast_callbacks.append((event, callback))
        return self

    def _dispatch(self, event_name: str, payload: Dict[str, Any]) -> None:
        for ev, cb in self._broadcast_callbacks:
            if ev == event_name:
                try:
                    cb(event_name, payload)
                except Exception:
                    logger.exception("broadcast callback for %s/%s crashed", self.topic, ev)

    async def send_broadcast(self, event: str, payload: Dict[str, Any]) -> bool:
        """Publish a broadcast event over the existing websocket connection.

        Wire format (Phoenix v2 array, broadcast frame):
            [join_ref, ref, topic, "broadcast", {"type": "broadcast", "event": ..., "payload": ...}]

        Returns False if the websocket isn't connected or this channel isn't
        joined yet — caller can fall back to the REST API in that case.

        Why this exists: Render Free has 100GB/month egress; doing 5Hz boss
        broadcasts as REST POSTs from the backend (~1KB each) eats ~1.3GB/day
        per active room. Sending the same payload over the existing
        long-lived websocket costs ~0 backend egress and uses ~80% less
        bandwidth on Render.
        """
        if not self._joined or self.client._ws is None:
            return False
        try:
            ref = self.client._next_ref()
            frame = [
                self._join_ref,
                ref,
                self.topic,
                "broadcast",
                {"type": "broadcast", "event": event, "payload": payload},
            ]
            await self.client._ws.send(json.dumps(frame))
            return True
        except Exception:
            logger.exception("send_broadcast failed for %s/%s", self.topic, event)
            return False


class RealtimeClient:
    """Long-lived Supabase Realtime websocket client. Auto-reconnecting.

    Usage:
        client = RealtimeClient(supabase_url="https://x.supabase.co", apikey="...")
        await client.start()                       # spawns background tasks
        ch = client.channel("room:abc:state")
        ch.on_broadcast("tank", lambda ev, p: print(p))
        await client.subscribe(ch)
        ...
        await client.stop()
    """

    # Diagnostic counters — exposed via /health to see whether broadcasts
    # are actually arriving over the websocket.
    frames_received_total: int = 0
    broadcasts_received_total: int = 0
    broadcasts_by_event: Dict[str, int] = {}
    last_broadcast_topic: str = ""
    last_broadcast_event: str = ""

    def __init__(self, supabase_url: str, apikey: str) -> None:
        # Build the wss URL the way the JS client does:
        #   wss://<host>/realtime/v1/websocket?apikey=KEY&vsn=2.0.0
        ws_url = supabase_url.rstrip("/")
        ws_url = ws_url.replace("https://", "wss://").replace("http://", "ws://")
        self._url = f"{ws_url}/realtime/v1/websocket?apikey={apikey}&vsn=2.0.0"
        self._apikey = apikey
        self._ws: Optional[websockets.ClientConnection] = None
        self._channels: Dict[str, RealtimeChannel] = {}
        self._ref_counter = 0
        self._stop_event: Optional[asyncio.Event] = None
        self._listen_task: Optional[asyncio.Task] = None
        self._heartbeat_task: Optional[asyncio.Task] = None
        # Track in-flight join requests so we can resolve their futures
        # when the matching phx_reply arrives.
        self._pending_joins: Dict[str, asyncio.Future] = {}
        # Background task that owns the connect/listen lifecycle.
        self._supervisor_task: Optional[asyncio.Task] = None

    # -------- public API --------

    def channel(self, topic: str) -> RealtimeChannel:
        ch = RealtimeChannel(self, topic)
        self._channels[ch.topic] = ch
        return ch

    async def start(self) -> None:
        """Connect the websocket and start the listen + heartbeat loops."""
        if self._supervisor_task and not self._supervisor_task.done():
            return
        self._stop_event = asyncio.Event()
        self._supervisor_task = asyncio.create_task(self._supervise(), name="rt-supervise")

    async def stop(self) -> None:
        if self._stop_event:
            self._stop_event.set()
        if self._supervisor_task:
            try:
                await asyncio.wait_for(self._supervisor_task, timeout=2.0)
            except asyncio.TimeoutError:
                self._supervisor_task.cancel()
        self._supervisor_task = None
        await self._teardown()

    async def subscribe(self, channel: RealtimeChannel) -> bool:
        """Send phx_join for a channel and wait for the reply.
        Returns True if the channel joined successfully."""
        # Wait for the supervisor to bring the websocket up, including
        # a fresh reconnect if we got called mid-disconnect.
        for _ in range(50):
            if self._ws is not None:
                break
            await asyncio.sleep(0.1)
        if self._ws is None:
            logger.warning("subscribe(%s): websocket never came up", channel.topic)
            return False

        ref = self._next_ref()
        channel._join_ref = ref
        fut: asyncio.Future = asyncio.get_event_loop().create_future()
        self._pending_joins[ref] = fut

        join_msg = [
            ref,                 # join_ref
            ref,                 # ref
            channel.topic,
            "phx_join",
            {
                "config": {
                    # self=True so we DO receive our own broadcasts back.
                    # Why: the backend publishes boss state on the same socket
                    # it subscribes on. With self=False, ALL broadcast frames
                    # appear to be filtered out for this socket — including
                    # broadcasts from OTHER clients (browser tabs publishing
                    # tank events). Setting self=True ensures every broadcast
                    # on the topic is delivered, and the boss filters its
                    # own publications by inspecting the payload.id.
                    "broadcast": {"ack": False, "self": True},
                    "presence": {"key": "", "enabled": False},
                    "private": False,
                    "postgres_changes": [],
                },
                "access_token": self._apikey,
            },
        ]
        try:
            await self._ws.send(json.dumps(join_msg))
        except Exception:
            logger.exception("failed to send phx_join for %s", channel.topic)
            self._pending_joins.pop(ref, None)
            return False

        try:
            ok = await asyncio.wait_for(fut, timeout=JOIN_TIMEOUT_SEC)
            channel._joined = ok
            return ok
        except asyncio.TimeoutError:
            logger.warning("join timeout for %s", channel.topic)
            self._pending_joins.pop(ref, None)
            return False

    # -------- internals --------

    def _next_ref(self) -> str:
        self._ref_counter += 1
        return str(self._ref_counter)

    async def _supervise(self) -> None:
        """Connect → listen → reconnect loop. Runs until stop() is called."""
        assert self._stop_event is not None
        while not self._stop_event.is_set():
            try:
                logger.info("Connecting to Supabase Realtime...")
                self._ws = await websockets.connect(self._url, max_size=2**20)
                logger.info("Realtime connected")

                # Resubscribe any channels that were previously joined
                # (e.g., after a reconnect).
                resub: List[asyncio.Task] = []
                for ch in self._channels.values():
                    if ch._joined:
                        ch._joined = False  # reset so subscribe() retries
                        resub.append(asyncio.create_task(self.subscribe(ch)))

                # Spawn the heartbeat + listen tasks.
                self._heartbeat_task = asyncio.create_task(self._heartbeat_loop())
                # Run the listen loop in this coroutine until the connection
                # closes or stop_event fires.
                await self._listen_loop()
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.exception("Realtime supervisor caught exception, will reconnect")
            finally:
                await self._teardown()

            if self._stop_event.is_set():
                break

            try:
                await asyncio.wait_for(self._stop_event.wait(), timeout=RECONNECT_DELAY_SEC)
            except asyncio.TimeoutError:
                pass  # delay elapsed, try again

    async def _listen_loop(self) -> None:
        assert self._ws is not None
        try:
            async for raw in self._ws:
                self.frames_received_total += 1
                self._handle_frame(raw if isinstance(raw, str) else raw.decode("utf-8"))
        except websockets.exceptions.ConnectionClosed:
            logger.info("Realtime websocket closed")

    def _handle_frame(self, raw: str) -> None:
        try:
            msg = json.loads(raw)
        except Exception:
            return
        if not isinstance(msg, list) or len(msg) < 5:
            return
        # Phoenix v2 array: [join_ref, ref, topic, event, payload].
        # We don't need join_ref for our dispatch logic.
        _join_ref, ref, topic, event, payload = msg[0], msg[1], msg[2], msg[3], msg[4]

        # phx_reply: resolves a pending join future
        if event == "phx_reply" and isinstance(payload, dict):
            status = payload.get("status")
            fut = self._pending_joins.pop(ref, None) if isinstance(ref, str) else None
            if fut and not fut.done():
                fut.set_result(status == "ok")
            return

        # broadcast: dispatch to channel callback
        if event == "broadcast" and isinstance(payload, dict) and isinstance(topic, str):
            self.broadcasts_received_total += 1
            inner_event = payload.get("event")
            if isinstance(inner_event, str):
                self.last_broadcast_event = inner_event
                self.broadcasts_by_event[inner_event] = self.broadcasts_by_event.get(inner_event, 0) + 1
            self.last_broadcast_topic = topic
            ch = self._channels.get(topic)
            if ch:
                inner_payload = payload.get("payload")
                if isinstance(inner_event, str) and isinstance(inner_payload, dict):
                    ch._dispatch(inner_event, inner_payload)
            return

        # phx_close / phx_error: server closed our channel
        if event in ("phx_close", "phx_error"):
            ch = self._channels.get(topic) if isinstance(topic, str) else None
            if ch:
                ch._joined = False
            return

        # Other events (presence_state, presence_diff, system) — ignored.

    async def _heartbeat_loop(self) -> None:
        assert self._ws is not None
        try:
            while self._ws is not None:
                await asyncio.sleep(HEARTBEAT_INTERVAL_SEC)
                if self._ws is None:
                    return
                ref = self._next_ref()
                try:
                    await self._ws.send(json.dumps([None, ref, "phoenix", "heartbeat", {}]))
                except Exception:
                    return
        except asyncio.CancelledError:
            return

    async def _teardown(self) -> None:
        if self._heartbeat_task:
            self._heartbeat_task.cancel()
            self._heartbeat_task = None
        if self._ws is not None:
            try:
                await self._ws.close()
            except Exception:
                pass
            self._ws = None
        # Cancel any pending joins so subscribe() doesn't hang on the next loop.
        for fut in self._pending_joins.values():
            if not fut.done():
                fut.set_result(False)
        self._pending_joins.clear()


# Suppress unused warnings during incremental development.
_ = Awaitable
