'use client';

/**
 * usePeerLink — direct browser-to-browser data link for game state.
 *
 * Supabase Realtime relays every message through a server over a TCP
 * websocket: ~60-80ms one way here, and a single lost packet stalls
 * everything behind it. For tank positions we'd rather drop a stale
 * update than wait for it, so each pair of players opens a WebRTC
 * DataChannel in unreliable/unordered mode (UDP-like) and sends state
 * directly. Supabase is only used for the one-time SDP/ICE handshake
 * (`room:{id}:p2p`), and stays the fallback transport whenever a direct
 * link can't be made (strict NATs; we have STUN but no TURN).
 *
 * Also measures round-trip time per peer with ping/pong frames.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { getSupabase } from '../supabaseClient';

const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];
const HELLO_INTERVAL_MS = 3_000;
const PING_INTERVAL_MS = 1_000;

interface Signal {
  from: string;
  to: string;
  sdp?: RTCSessionDescriptionInit;
  ice?: RTCIceCandidateInit;
  hello?: boolean;
}

interface Peer {
  pc: RTCPeerConnection;
  dc: RTCDataChannel | null;
  pendingIce: RTCIceCandidateInit[];
}

type Frame =
  | { k: 'ping'; t: number }
  | { k: 'pong'; t: number }
  | { k: 'msg'; e: string; p: unknown };

export interface PeerLink {
  /** Send to every peer with an open link. Returns the peer ids reached. */
  send: (event: string, payload: unknown) => Set<string>;
  /** Peers with an open direct link right now (live ref, no re-render). */
  openPeersRef: { current: Set<string> };
  /** Smoothed round-trip time per peer in ms (state, ~1Hz updates). */
  rtt: Record<string, number>;
}

export function usePeerLink(
  roomId: string | null,
  selfId: string,
  enabled: boolean,
  onMessage: (event: string, payload: unknown, from: string) => void,
): PeerLink {
  const onMessageRef = useRef(onMessage);
  onMessageRef.current = onMessage;

  const peersRef = useRef<Map<string, Peer>>(new Map());
  const openPeersRef = useRef<Set<string>>(new Set());
  const rttRef = useRef<Record<string, number>>({});
  const [rtt, setRtt] = useState<Record<string, number>>({});

  useEffect(() => {
    if (!enabled || !roomId || !selfId) return;
    const supabase = getSupabase();
    const channel: RealtimeChannel = supabase.channel(`room:${roomId}:p2p`, {
      config: { broadcast: { self: false, ack: false } },
    });
    const peers = peersRef.current;
    let closed = false;

    const signal = (s: Omit<Signal, 'from'>) => {
      void channel.send({ type: 'broadcast', event: 'sig', payload: { ...s, from: selfId } });
    };

    const wireChannel = (peerId: string, dc: RTCDataChannel) => {
      const peer = peers.get(peerId);
      if (peer) peer.dc = dc;
      dc.onopen = () => {
        openPeersRef.current.add(peerId);
      };
      dc.onclose = () => {
        openPeersRef.current.delete(peerId);
      };
      dc.onmessage = (ev) => {
        let f: Frame;
        try {
          f = JSON.parse(ev.data as string) as Frame;
        } catch {
          return;
        }
        if (f.k === 'ping') {
          if (dc.readyState === 'open') dc.send(JSON.stringify({ k: 'pong', t: f.t }));
        } else if (f.k === 'pong') {
          const sample = performance.now() - f.t;
          const prev = rttRef.current[peerId];
          rttRef.current[peerId] = prev === undefined ? sample : prev * 0.7 + sample * 0.3;
        } else if (f.k === 'msg') {
          onMessageRef.current(f.e, f.p, peerId);
        }
      };
    };

    const dropPeer = (peerId: string) => {
      const peer = peers.get(peerId);
      if (!peer) return;
      try {
        peer.dc?.close();
        peer.pc.close();
      } catch {
        /* ignore */
      }
      peers.delete(peerId);
      openPeersRef.current.delete(peerId);
      delete rttRef.current[peerId];
    };

    const createPeer = (peerId: string, initiator: boolean): Peer => {
      const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
      const peer: Peer = { pc, dc: null, pendingIce: [] };
      peers.set(peerId, peer);
      pc.onicecandidate = (ev) => {
        if (ev.candidate) signal({ to: peerId, ice: ev.candidate.toJSON() });
      };
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
          dropPeer(peerId);
        }
      };
      if (initiator) {
        // Unreliable + unordered: a late position is useless, so never
        // retransmit and never hold newer frames behind a lost one.
        wireChannel(peerId, pc.createDataChannel('state', { ordered: false, maxRetransmits: 0 }));
      } else {
        pc.ondatachannel = (ev) => wireChannel(peerId, ev.channel);
      }
      return peer;
    };

    const startOffer = async (peerId: string) => {
      const peer = createPeer(peerId, true);
      const offer = await peer.pc.createOffer();
      await peer.pc.setLocalDescription(offer);
      signal({ to: peerId, sdp: offer });
    };

    channel.on('broadcast', { event: 'sig' }, async ({ payload }) => {
      const s = payload as Signal;
      if (!s || !s.from || s.from === selfId) return;
      try {
        if (s.hello && s.to === 'all') {
          // The lower id makes the offer, so two peers never both offer.
          if (selfId < s.from && !peers.has(s.from)) await startOffer(s.from);
          return;
        }
        if (s.to !== selfId) return;
        if (s.sdp?.type === 'offer') {
          if (peers.has(s.from)) dropPeer(s.from); // restart
          const peer = createPeer(s.from, false);
          await peer.pc.setRemoteDescription(s.sdp);
          for (const c of peer.pendingIce) await peer.pc.addIceCandidate(c);
          peer.pendingIce = [];
          const answer = await peer.pc.createAnswer();
          await peer.pc.setLocalDescription(answer);
          signal({ to: s.from, sdp: answer });
        } else if (s.sdp?.type === 'answer') {
          const peer = peers.get(s.from);
          if (peer && !peer.pc.currentRemoteDescription) {
            await peer.pc.setRemoteDescription(s.sdp);
            for (const c of peer.pendingIce) await peer.pc.addIceCandidate(c);
            peer.pendingIce = [];
          }
        } else if (s.ice) {
          const peer = peers.get(s.from);
          if (!peer) return;
          if (peer.pc.remoteDescription) await peer.pc.addIceCandidate(s.ice);
          else peer.pendingIce.push(s.ice);
        }
      } catch {
        // A failed handshake just leaves this pair on the Supabase fallback.
      }
    });

    channel.subscribe((status) => {
      if (status === 'SUBSCRIBED' && !closed) signal({ to: 'all', hello: true });
    });

    // Keep saying hello so late joiners and dropped links get (re)built.
    const hello = setInterval(() => signal({ to: 'all', hello: true }), HELLO_INTERVAL_MS);
    const ping = setInterval(() => {
      const t = performance.now();
      for (const peer of peers.values()) {
        if (peer.dc?.readyState === 'open') peer.dc.send(JSON.stringify({ k: 'ping', t }));
      }
      setRtt({ ...rttRef.current });
    }, PING_INTERVAL_MS);

    return () => {
      closed = true;
      clearInterval(hello);
      clearInterval(ping);
      for (const id of Array.from(peers.keys())) dropPeer(id);
      void supabase.removeChannel(channel);
      setRtt({});
    };
  }, [roomId, selfId, enabled]);

  const send = useMemo(
    () => (event: string, payload: unknown) => {
      const reached = new Set<string>();
      const frame = JSON.stringify({ k: 'msg', e: event, p: payload });
      for (const [id, peer] of peersRef.current) {
        if (peer.dc?.readyState === 'open') {
          try {
            peer.dc.send(frame);
            reached.add(id);
          } catch {
            /* fall back to Supabase for this peer */
          }
        }
      }
      return reached;
    },
    [],
  );

  return { send, openPeersRef, rtt };
}
