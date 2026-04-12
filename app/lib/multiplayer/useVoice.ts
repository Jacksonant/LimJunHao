'use client';

/**
 * useVoice — WebRTC mesh voice chat (Phase 5).
 *
 * Each player joins a `room:{id}:voice` Supabase Realtime channel for
 * SDP/ICE signaling, then opens an RTCPeerConnection to every other player
 * in the room. The actual audio flows peer-to-peer (not through Supabase).
 *
 * Mesh is fine up to ~6 players. Beyond that, an SFU like LiveKit would be
 * needed — out of scope for v1.
 *
 * Push-to-talk: hold V to enable mic. Release to mute (still connected).
 * Mic permission is requested on first PTT press.
 *
 * Failure modes (all silently degrade — voice never blocks gameplay):
 *  - Browser denies mic permission → button shows error, voice disabled
 *  - WebRTC peer connection fails → that one peer is silent, others work
 *  - Channel disconnects → voice teardown, reconnects on next join
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { getSupabase } from '../supabaseClient';

interface UseVoiceOptions {
  roomId: string | null;
  selfAnonId: string;
  enabled: boolean; // false = don't connect at all (e.g., before lobby join)
}

export interface VoiceState {
  micOn: boolean;
  micGranted: boolean;
  micError: string | null;
  /** anonIds of remote peers we have an open connection to */
  connectedPeers: string[];
  /** Hold the mic open (push-to-talk). Releases the audio track when false. */
  setMicOn: (on: boolean) => void;
}

interface PeerEntry {
  pc: RTCPeerConnection;
  remoteAudio: HTMLAudioElement;
}

interface SignalPayload {
  from: string;
  to: string;
  sdp?: RTCSessionDescriptionInit;
  ice?: RTCIceCandidateInit;
  hello?: boolean;
}

const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

export function useVoice({ roomId, selfAnonId, enabled }: UseVoiceOptions): VoiceState {
  const [micOn, setMicOnState] = useState(false);
  const [micGranted, setMicGranted] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const [connectedPeers, setConnectedPeers] = useState<string[]>([]);

  // Refs for things that must not trigger re-renders
  const channelRef = useRef<RealtimeChannel | null>(null);
  const peersRef = useRef<Map<string, PeerEntry>>(new Map());
  const localStreamRef = useRef<MediaStream | null>(null);
  const localAudioTrackRef = useRef<MediaStreamTrack | null>(null);

  const refreshPeerList = () => {
    setConnectedPeers(Array.from(peersRef.current.keys()).sort());
  };

  // -- mic acquisition (lazy on first PTT) --
  const ensureMic = async (): Promise<boolean> => {
    if (localStreamRef.current) return true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
        video: false,
      });
      localStreamRef.current = stream;
      const track = stream.getAudioTracks()[0] ?? null;
      localAudioTrackRef.current = track;
      // Start muted; PTT toggles enabled.
      if (track) track.enabled = false;
      // Add to existing peers
      for (const { pc } of peersRef.current.values()) {
        if (track) pc.addTrack(track, stream);
      }
      setMicGranted(true);
      setMicError(null);
      return true;
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'mic_denied';
      setMicError(msg);
      setMicGranted(false);
      return false;
    }
  };

  // -- create + wire a peer connection --
  const makePeer = (peerId: string, isInitiator: boolean): PeerEntry => {
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    const remoteAudio = new Audio();
    remoteAudio.autoplay = true;

    // If we already have a local mic track, attach it
    const track = localAudioTrackRef.current;
    if (track && localStreamRef.current) {
      pc.addTrack(track, localStreamRef.current);
    }

    pc.ontrack = (ev) => {
      const [stream] = ev.streams;
      if (stream) {
        remoteAudio.srcObject = stream;
        // Some browsers need an explicit play() after autoplay attribute
        void remoteAudio.play().catch(() => undefined);
      }
    };

    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        sendSignal({ from: selfAnonId, to: peerId, ice: ev.candidate.toJSON() });
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        const entry = peersRef.current.get(peerId);
        if (entry) {
          entry.pc.close();
          entry.remoteAudio.pause();
          entry.remoteAudio.srcObject = null;
          peersRef.current.delete(peerId);
          refreshPeerList();
        }
      }
    };

    if (isInitiator) {
      void (async () => {
        try {
          const offer = await pc.createOffer({ offerToReceiveAudio: true });
          await pc.setLocalDescription(offer);
          sendSignal({ from: selfAnonId, to: peerId, sdp: offer });
        } catch {
          /* ignore — peer will retry on next hello */
        }
      })();
    }

    return { pc, remoteAudio };
  };

  const sendSignal = (payload: SignalPayload) => {
    const channel = channelRef.current;
    if (!channel) return;
    void channel.send({ type: 'broadcast', event: 'sig', payload });
  };

  // -- main effect: subscribe to signaling channel --
  useEffect(() => {
    if (!enabled || !roomId || !selfAnonId) return;

    const supabase = getSupabase();
    const channel = supabase.channel(`room:${roomId}:voice`, {
      config: { broadcast: { self: false, ack: false } },
    });
    channelRef.current = channel;

    channel.on('broadcast', { event: 'sig' }, async ({ payload }) => {
      const sig = payload as SignalPayload | undefined;
      if (!sig || sig.to !== selfAnonId) return;
      const peerId = sig.from;
      if (!peerId || peerId === selfAnonId) return;

      // Hello → other peer just announced themselves; respond by becoming
      // the initiator if our anonId sorts higher (deterministic tiebreak).
      if (sig.hello) {
        if (peersRef.current.has(peerId)) return;
        const initiator = selfAnonId > peerId;
        const entry = makePeer(peerId, initiator);
        peersRef.current.set(peerId, entry);
        refreshPeerList();
        if (!initiator) {
          // Send our own hello back so the peer creates their connection
          sendSignal({ from: selfAnonId, to: peerId, hello: true });
        }
        return;
      }

      let entry = peersRef.current.get(peerId);
      if (!entry) {
        entry = makePeer(peerId, false);
        peersRef.current.set(peerId, entry);
        refreshPeerList();
      }
      const pc = entry.pc;

      try {
        if (sig.sdp) {
          await pc.setRemoteDescription(new RTCSessionDescription(sig.sdp));
          if (sig.sdp.type === 'offer') {
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            sendSignal({ from: selfAnonId, to: peerId, sdp: answer });
          }
        } else if (sig.ice) {
          await pc.addIceCandidate(new RTCIceCandidate(sig.ice));
        }
      } catch {
        /* ignore — bad signal, peer will retry */
      }
    });

    channel.subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        // Announce self via broadcast — every other client will respond
        // and we'll set up peer connections to each.
        // Use anonId 'all' as the recipient so anyone in the room handles it.
        // We'll filter by from === self in the handler.
        // Trick: we use a dedicated 'allcall' event so peers know to greet us.
        void channel.send({
          type: 'broadcast',
          event: 'sig',
          payload: { from: selfAnonId, to: 'all', hello: true } as SignalPayload,
        });
      }
    });

    // Listen for the 'all' broadcasts and treat them like a hello
    channel.on('broadcast', { event: 'sig' }, ({ payload }) => {
      const sig = payload as SignalPayload | undefined;
      if (!sig || sig.to !== 'all' || !sig.hello) return;
      const peerId = sig.from;
      if (!peerId || peerId === selfAnonId) return;
      if (peersRef.current.has(peerId)) return;
      // Reply with a directed hello
      sendSignal({ from: selfAnonId, to: peerId, hello: true });
    });

    return () => {
      // Tear down all peers + tracks
      for (const { pc, remoteAudio } of peersRef.current.values()) {
        try { pc.close(); } catch { /* ignore */ }
        remoteAudio.pause();
        remoteAudio.srcObject = null;
      }
      peersRef.current.clear();
      setConnectedPeers([]);

      const local = localStreamRef.current;
      if (local) {
        for (const t of local.getTracks()) t.stop();
      }
      localStreamRef.current = null;
      localAudioTrackRef.current = null;
      setMicGranted(false);
      setMicOnState(false);

      try {
        void supabase.removeChannel(channel);
      } catch { /* ignore */ }
      channelRef.current = null;
    };
  }, [enabled, roomId, selfAnonId]);

  const setMicOn = useMemo(() => {
    return (on: boolean) => {
      if (on) {
        // Lazy mic acquisition on first PTT press
        if (!localStreamRef.current) {
          void ensureMic().then((ok) => {
            if (!ok) return;
            const t = localAudioTrackRef.current;
            if (t) t.enabled = true;
            setMicOnState(true);
          });
          return;
        }
        const t = localAudioTrackRef.current;
        if (t) t.enabled = true;
        setMicOnState(true);
      } else {
        const t = localAudioTrackRef.current;
        if (t) t.enabled = false;
        setMicOnState(false);
      }
    };
    // ensureMic captures setters via closure; deps stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return useMemo(
    () => ({ micOn, micGranted, micError, connectedPeers, setMicOn }),
    [micOn, micGranted, micError, connectedPeers, setMicOn],
  );
}
