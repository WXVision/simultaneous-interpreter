import { useEffect, useRef, useCallback, useState } from 'react';

const PROXY_URL = import.meta.env.VITE_PROXY_URL || 'ws://localhost:3001';
const SAMPLE_RATE = 16000;
const CHUNK_INTERVAL_MS = 250; // send audio chunks every 250ms

/**
 * useTranslation — manages the full WebSocket connection lifecycle
 * and PCM audio pipeline for real-time simultaneous translation.
 *
 * Flow:
 *  1. Client connects to Node.js proxy via WebSocket
 *  2. Sends { type: 'start', sourceLang, targetLang }
 *  3. Proxy sets up Gemini Live session with system prompt
 *  4. Proxy replies { type: 'ready' }
 *  5. Client starts sending PCM audio chunks: { type: 'audio', data: base64 }
 *  6. Proxy streams back { type: 'transcript', text } and { type: 'audio', data, mimeType }
 *  7. Client plays audio and displays text
 */
export function useTranslation({
  active,
  sourceLang,
  targetLang,
  micStream,           // MediaStream from useAudioLevel 
  onTranscript,        // (text: string) => void
  onStateChange,       // ('idle'|'connecting'|'active'|'error') => void
}) {
  const wsRef = useRef(null);
  const processorRef = useRef(null);
  const audioCtxRef = useRef(null);
  const playbackCtxRef = useRef(null);
  const chunkBufferRef = useRef([]);
  const sendIntervalRef = useRef(null);
  const [connectionState, setConnectionState] = useState('idle');

  const updateState = useCallback((state) => {
    setConnectionState(state);
    onStateChange?.(state);
  }, [onStateChange]);

  // PCM Int16 buffer → Base64 string
  function encodeAudioChunk(float32Array) {
    const pcm16 = new Int16Array(float32Array.length);
    for (let i = 0; i < float32Array.length; i++) {
      const s = Math.max(-1, Math.min(1, float32Array[i]));
      pcm16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    const bytes = new Uint8Array(pcm16.buffer);
    let binary = '';
    for (let i = 0; i < bytes.byteLength; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary);
  }

  // Decode base64 PCM and play it 
  async function playAudioChunk(base64Data, mimeType) {
    try {
      if (!playbackCtxRef.current) {
        playbackCtxRef.current = new AudioContext({ sampleRate: 24000 });
      }
      const ctx = playbackCtxRef.current;

      const binaryStr = atob(base64Data);
      const bytes = new Uint8Array(binaryStr.length);
      for (let i = 0; i < binaryStr.length; i++) {
        bytes[i] = binaryStr.charCodeAt(i);
      }

      // Raw PCM Int16, 24kHz (Gemini output rate)
      const pcm16 = new Int16Array(bytes.buffer);
      const float32 = new Float32Array(pcm16.length);
      for (let i = 0; i < pcm16.length; i++) {
        float32[i] = pcm16[i] / 32768.0;
      }

      const audioBuffer = ctx.createBuffer(1, float32.length, 24000);
      audioBuffer.getChannelData(0).set(float32);

      const source = ctx.createBufferSource();
      source.buffer = audioBuffer;
      source.connect(ctx.destination);
      source.start();
    } catch (e) {
      console.error('[useTranslation] Audio playback error:', e);
    }
  }

  const stopSession = useCallback(() => {
    // Stop sending interval
    if (sendIntervalRef.current) {
      clearInterval(sendIntervalRef.current);
      sendIntervalRef.current = null;
    }

    // Stop mic processor
    if (processorRef.current) {
      processorRef.current.disconnect();
      processorRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }

    chunkBufferRef.current = [];

    // Tell proxy to stop
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'stop' }));
    }

    // Close WebSocket
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }

    if (playbackCtxRef.current) {
      playbackCtxRef.current.close().catch(() => {});
      playbackCtxRef.current = null;
    }

    updateState('idle');
  }, [updateState]);

  const startSession = useCallback(async () => {
    if (!micStream) {
      console.warn('[useTranslation] No mic stream available');
      updateState('error');
      return;
    }

    updateState('connecting');

    // Append the authentication token to the connection URL
    const token = import.meta.env.VITE_APP_TOKEN || '';
    const wsUrl = `${PROXY_URL}?token=${token}`;
    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;

    ws.onopen = () => {
      console.log('[useTranslation] Connected to proxy');
      ws.send(JSON.stringify({ type: 'start', sourceLang, targetLang }));
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);

        switch (msg.type) {
          case 'ready': {
            console.log('[useTranslation] Proxy ready — starting audio stream');
            updateState('active');
            setupMicPipeline(micStream);
            break;
          }

          case 'transcript': {
            if (msg.text?.trim()) {
              onTranscript?.(msg.text.trim());
            }
            break;
          }

          case 'audio': {
            playAudioChunk(msg.data, msg.mimeType);
            break;
          }

          case 'turnComplete':
            break; // could be used for UI feedback

          case 'error': {
            console.error('[useTranslation] Proxy error:', msg.message);
            updateState('error');
            break;
          }

          case 'disconnected': {
            updateState('idle');
            break;
          }
        }
      } catch (e) {
        console.error('[useTranslation] Message parse error:', e);
      }
    };

    ws.onerror = (e) => {
      console.error('[useTranslation] WebSocket error:', e);
      updateState('error');
    };

    ws.onclose = () => {
      console.log('[useTranslation] WebSocket closed');
      updateState('idle');
    };
  }, [micStream, sourceLang, targetLang, updateState, onTranscript]);

  function setupMicPipeline(stream) {
    try {
      const ctx = new AudioContext({ sampleRate: SAMPLE_RATE });
      audioCtxRef.current = ctx;

      const source = ctx.createMediaStreamSource(stream);

      // ScriptProcessor collects samples into buffer
      const processor = ctx.createScriptProcessor(4096, 1, 1);
      processorRef.current = processor;

      processor.onaudioprocess = (e) => {
        const samples = e.inputBuffer.getChannelData(0);
        chunkBufferRef.current.push(new Float32Array(samples));
      };

      source.connect(processor);
      processor.connect(ctx.destination); // required for onaudioprocess to fire

      // Every CHUNK_INTERVAL_MS, encode and send buffered PCM to proxy
      sendIntervalRef.current = setInterval(() => {
        if (!chunkBufferRef.current.length || wsRef.current?.readyState !== WebSocket.OPEN) return;

        // Merge all buffered chunks
        const totalLength = chunkBufferRef.current.reduce((sum, c) => sum + c.length, 0);
        const merged = new Float32Array(totalLength);
        let offset = 0;
        for (const chunk of chunkBufferRef.current) {
          merged.set(chunk, offset);
          offset += chunk.length;
        }
        chunkBufferRef.current = [];

        const base64 = encodeAudioChunk(merged);
        wsRef.current.send(JSON.stringify({ type: 'audio', data: base64 }));
      }, CHUNK_INTERVAL_MS);

    } catch (e) {
      console.error('[useTranslation] Mic pipeline setup error:', e);
      updateState('error');
    }
  }

  useEffect(() => {
    if (active && micStream) {
      startSession();
    } else if (!active) {
      stopSession();
    }
    return () => { if (!active) stopSession(); };
  }, [active, micStream, startSession, stopSession]);

  return { connectionState };
}
