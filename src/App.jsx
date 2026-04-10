import React, { useState, useRef, useCallback, useEffect } from 'react';
import { Settings, X, ArrowUpDown } from 'lucide-react';
import './index.css';

// --- Constants ---
const LANGUAGES = [
  // 东亚
  { code: 'zh-CN', label: '🇨🇳 中国普通话' },
  { code: 'yue-HK', label: '🇨🇳 中国广东话' },
  { code: 'zh-TW', label: '🇨🇳 台湾中文' },
  { code: 'ja-JP', label: '🇯🇵 日语' },
  { code: 'ko-KR', label: '🇰🇷 韩语' },
  // 东南亚
  { code: 'th-TH', label: '🇹🇭 泰语' },
  { code: 'vi-VN', label: '🇻🇳 越南语' },
  { code: 'id-ID', label: '🇮🇩 印尼语' },
  { code: 'ms-MY', label: '🇲🇾 马来语' },
  { code: 'fil-PH', label: '🇵🇭 菲律宾语' },
  { code: 'my-MM', label: '🇲🇲 缅甸语' },
  { code: 'km-KH', label: '🇰🇭 柬埔寨语' },
  // 南亚
  { code: 'hi-IN', label: '🇮🇳 印度语' },
  // 欧美
  { code: 'en-US', label: '🇺🇸 美式英语' },
  { code: 'en-GB', label: '🇬🇧 英式英语' },
  { code: 'fr-FR', label: '🇫🇷 法语' },
  { code: 'de-DE', label: '🇩🇪 德语' },
  { code: 'es-ES', label: '🇪🇸 西班牙语' },
  { code: 'pt-BR', label: '🇧🇷 葡萄牙语（巴西）' },
  { code: 'ru-RU', label: '🇷🇺 俄语' },
  { code: 'ar-SA', label: '🇸🇦 阿拉伯语' },
];

const PROXY_URL = import.meta.env.VITE_PROXY_URL || 'ws://localhost:3001';
const SAMPLE_RATE = 16000;

// --- Status Pill ---
function StatusPill({ state }) {
  const cfg = {
    idle:       { dot: 'bg-white/30',                     text: 'text-white/40',  border: 'border-white/10',      label: 'Ready' },
    connecting: { dot: 'bg-yellow-400 animate-pulse',     text: 'text-yellow-400', border: 'border-yellow-400/40', label: 'Connecting' },
    active:     { dot: 'bg-[#22D3EE] animate-pulse',      text: 'text-[#22D3EE]',  border: 'border-[#22D3EE]/40',  label: 'Listening' },
    error:      { dot: 'bg-red-400',                      text: 'text-red-400',   border: 'border-red-400/40',    label: 'Error' },
  };
  const c = cfg[state] ?? cfg.idle;
  return (
    <div className={`inline-flex items-center gap-2 px-4 py-1.5 rounded-full text-xs font-heading tracking-widest uppercase border ${c.border} ${c.text}`}>
      <span className={`w-1.5 h-1.5 rounded-full flex-none ${c.dot}`} />
      {c.label}
    </div>
  );
}

// --- Orb ---
function TranslationOrb({ state, audioLevelRef, onToggle }) {
  const orbRef = useRef(null);
  const glowRef = useRef(null);  // separate GPU layer for glow
  const rafRef = useRef(null);
  const smoothRef = useRef(1);
  const smoothGlowRef = useRef(0);

  // Audio-reactive animation via rAF — only mutates transform & opacity (GPU composited)
  useEffect(() => {
    if (state !== 'active') {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      if (orbRef.current)  orbRef.current.style.transform = '';
      if (glowRef.current) glowRef.current.style.opacity = '0';
      return;
    }
    const tick = () => {
      const level = audioLevelRef.current ?? 0;
      // Smooth the scale
      const targetScale = 1 + level * 0.28;
      smoothRef.current += (targetScale - smoothRef.current) * 0.15;
      // Smooth the glow opacity
      smoothGlowRef.current += (level - smoothGlowRef.current) * 0.15;

      if (orbRef.current) {
        orbRef.current.style.transform = `scale(${smoothRef.current.toFixed(3)}) translateZ(0)`;
      }
      if (glowRef.current) {
        // Opacity only — GPU composited layer, zero repaint cost
        glowRef.current.style.opacity = smoothGlowRef.current.toFixed(3);
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => { if (rafRef.current) cancelAnimationFrame(rafRef.current); };
  }, [state, audioLevelRef]);

  const isActive = state === 'active' || state === 'connecting';
  return (
    <div className="relative flex justify-center items-center" style={{ width: 260, height: 260 }}>
      {/* Glow halo on its own GPU layer — only opacity is animated */}
      <div ref={glowRef} className="orb-glow" style={{ opacity: 0 }} />
      {isActive && (
        <div className="absolute rounded-full border border-[#22D3EE]/20 animate-ping pointer-events-none"
             style={{ width: 280, height: 280, animationDuration: '2s', willChange: 'transform, opacity' }} />
      )}
      <button
        id="orb-button"
        ref={orbRef}
        onClick={onToggle}
        disabled={state === 'connecting'}
        className={`relative rounded-full cursor-pointer focus:outline-none focus:ring-4 focus:ring-[#22D3EE]/30 transition-[background,border-radius,filter] duration-700 disabled:cursor-wait ${isActive ? 'orb-active' : 'orb-idle'}`}
        style={{ width: 220, height: 220, WebkitTapHighlightColor: 'transparent' }}
        aria-label={isActive ? 'Stop translation' : 'Start translation'}
        aria-pressed={isActive}
      >
        <div className={`absolute inset-0 rounded-full flex items-center justify-center transition-opacity duration-500 ${isActive ? 'opacity-0' : 'opacity-100'}`}>
          <span className="font-heading text-white/90 tracking-widest uppercase text-[13px] select-none">TAP TO SPEAK</span>
        </div>
        {state === 'connecting' && (
          <div className="absolute inset-0 rounded-full flex items-center justify-center">
            <div className="w-8 h-8 border-2 border-white/20 border-t-[#22D3EE] rounded-full animate-spin" />
          </div>
        )}
      </button>
    </div>
  );
}

// --- Transcript List ---
// Detect if text is likely a CJK script (Chinese/Japanese/Korean)
function isCjk(text) {
  return /[\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7A3\u3400-\u4DBF\uF900-\uFAFF]/.test(text);
}
// Guess the language family of a text ('cjk' | 'latin')
function scriptOf(text) { return isCjk(text) ? 'cjk' : 'latin'; }
// Is the target language a CJK language?
function targetIsCjk(langCode) {
  return ['zh-CN','zh-TW','yue-HK','ja-JP','ko-KR'].includes(langCode);
}

function TranscriptList({ messages, isActive }) {
  const listRef = useRef(null);
  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [messages]);

  return (
    <div ref={listRef} className="w-full mask-y-fade overflow-y-auto" style={{ maxHeight: '40vh' }}
         role="log" aria-label="Translation transcript" aria-live="polite">
      <div className="flex flex-col items-center px-6 pb-8 pt-4 gap-6">
        {messages.map((msg) => {
            // Determine color: cyan = target language, white = source language
            const textScript = scriptOf(msg.text);
            const tgtIsCjk = targetIsCjk(msg.targetLang);
            // Text is target if its script matches target lang family
            const isTarget = tgtIsCjk ? textScript === 'cjk' : textScript === 'latin';
            return (
              <div key={msg.id} className="w-full flex flex-col items-center text-center">
                <p className={`font-heading text-[17px] leading-relaxed ${
                  isTarget
                    ? 'text-[#22D3EE] drop-shadow-[0_0_8px_rgba(34,211,238,0.25)]'
                    : 'text-white/90'
                }`}>
                  {msg.text}
                </p>
              </div>
            );
          })}
        {isActive && (
          <div className="flex items-center gap-1.5 py-2">
            {[0, 120, 240].map((d) => (
              <div key={d} className="w-1.5 h-1.5 rounded-full bg-[#22D3EE]/70 animate-bounce" style={{ animationDelay: `${d}ms` }} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// --- Language Selector ---
function LanguageSelector({ label, value, onChange, accentCyan, isOpen, onToggle, disabled }) {
  const selected = LANGUAGES.find((l) => l.code === value) ?? LANGUAGES[0];
  return (
    <div className="relative" onClick={(e) => e.stopPropagation()}>
      <button
        onClick={disabled ? undefined : onToggle}
        className={`w-full text-left p-4 rounded-xl flex justify-between items-center transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-[#22D3EE]/50
          ${disabled ? 'opacity-40 cursor-not-allowed bg-[#1E293B]/20 border border-white/5'
            : `cursor-pointer ${accentCyan ? 'bg-[#1E293B]/40 border border-[#22D3EE]/30 hover:bg-[#1E293B]/70' : 'bg-[#1E293B]/40 border border-white/5 hover:bg-[#1E293B]/70'}`}`}
        aria-haspopup="listbox" aria-expanded={isOpen && !disabled} aria-disabled={disabled}
      >
        <div className="flex flex-col">
          <span className={`font-heading text-xs uppercase tracking-widest mb-1.5 ${accentCyan ? 'text-[#22D3EE]/70' : 'text-white/50'}`}>{label}</span>
          <span className={`text-[15px] ${accentCyan ? 'text-[#22D3EE]' : 'text-white'}`}>{selected.label}</span>
        </div>
        <span className={`text-sm font-heading ${accentCyan ? 'text-[#22D3EE]/50' : 'text-white/30'}`}>▾</span>
      </button>
      {isOpen && !disabled && (
        <div className="absolute bottom-full mb-2 left-0 right-0 bg-[#0F172A] border border-white/10 rounded-xl overflow-y-auto overscroll-contain z-10 shadow-2xl" style={{ maxHeight: 240 }} role="listbox">
          {LANGUAGES.map((lang) => (
            <button key={lang.code} role="option" aria-selected={lang.code === value}
              onClick={() => onChange(lang.code)}
              className={`w-full text-left px-4 py-3 text-[14px] cursor-pointer transition-colors duration-150 ${lang.code === value ? 'bg-[#22D3EE]/10 text-[#22D3EE]' : 'text-white/70 hover:bg-white/5 hover:text-white'}`}>
              {lang.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// --- Settings Modal ---
function SettingsModal({ isOpen, onClose, sourceLang, targetLang, onSourceChange, onTargetChange, onSwap, isTranslating }) {
  const [openDropdown, setOpenDropdown] = useState(null);
  useEffect(() => { if (!isOpen) setOpenDropdown(null); }, [isOpen]);
  const toggleDropdown = useCallback((key) => setOpenDropdown((p) => p === key ? null : key), []);

  const touchStartY = useRef(null);
  const handleTouchStart = useCallback((e) => { touchStartY.current = e.touches[0].clientY; }, []);
  const handleTouchEnd = useCallback((e) => {
    if (touchStartY.current && e.changedTouches[0].clientY - touchStartY.current > 60) onClose();
    touchStartY.current = null;
  }, [onClose]);

  return (
    <div className={`absolute inset-0 z-50 flex items-end justify-center transition-opacity duration-300 ${isOpen ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'}`}>
      <div id="settings-backdrop" className="absolute inset-0 bg-[#020617]/60 backdrop-blur-sm" onClick={onClose} />
      <div id="settings-panel" onTouchStart={handleTouchStart} onTouchEnd={handleTouchEnd}
        onClick={() => setOpenDropdown(null)}
        className={`relative w-full bg-[#0F172A]/90 backdrop-blur-2xl border-t border-white/10 rounded-t-[32px] p-6 pb-10 flex flex-col gap-5 transform transition-transform duration-300 ease-out ${isOpen ? 'translate-y-0' : 'translate-y-full'}`}>
        <div className="w-10 h-1 bg-white/20 rounded-full mx-auto" />
        <div className="flex justify-center items-center">
          <h2 className="font-heading text-xl text-white tracking-widest">SETTINGS</h2>
        </div>
        {isTranslating && (
          <div className="flex items-center gap-3 px-4 py-3 rounded-xl bg-[#22D3EE]/5 border border-[#22D3EE]/20">
            <span className="w-2 h-2 rounded-full bg-[#22D3EE] animate-pulse flex-none" />
            <p className="font-heading text-xs text-[#22D3EE]/80 uppercase tracking-wider">Stop translation to change languages</p>
          </div>
        )}
        <div className="flex flex-col gap-3">
          <LanguageSelector label="Input Language" value={sourceLang}
            onChange={(l) => { onSourceChange(l); setOpenDropdown(null); }}
            accentCyan={false} isOpen={openDropdown === 'source'} onToggle={() => toggleDropdown('source')} disabled={isTranslating} />
          <div className="flex justify-center">
            <button id="swap-languages-btn" onClick={() => { setOpenDropdown(null); onSwap(); }} disabled={isTranslating}
              className="w-10 h-10 rounded-full bg-[#1E293B] border border-white/10 flex items-center justify-center cursor-pointer hover:bg-[#22D3EE]/10 hover:border-[#22D3EE]/30 transition-all duration-200 focus:outline-none focus:ring-2 focus:ring-[#22D3EE]/40 disabled:opacity-40 disabled:cursor-not-allowed"
              aria-label="Swap languages"><ArrowUpDown className="w-4 h-4 text-[#22D3EE]/70" /></button>
          </div>
          <LanguageSelector label="Output Language" value={targetLang}
            onChange={(l) => { onTargetChange(l); setOpenDropdown(null); }}
            accentCyan={true} isOpen={openDropdown === 'target'} onToggle={() => toggleDropdown('target')} disabled={isTranslating} />
        </div>
        <button id="apply-settings-btn" onClick={onClose}
          className="w-full py-4 rounded-xl bg-[#0891B2] hover:bg-[#22D3EE] text-[#020617] font-heading font-semibold text-[14px] tracking-widest uppercase transition-colors duration-200 cursor-pointer focus:outline-none focus:ring-4 focus:ring-[#22D3EE]/30 active:scale-[0.98]">
          Done
        </button>
      </div>
    </div>
  );
}

// --- Main App ---
export default function App() {
  const [appState, setAppState] = useState('idle'); // idle | connecting | active | error
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [sourceLang, setSourceLang] = useState('en-US');
  const [targetLang, setTargetLang] = useState('zh-CN');
  const [transcript, setTranscript] = useState([]);

  // Audio level stored as a ref — updated every rAF frame without triggering re-renders
  const audioLevelRef = useRef(0);
  const msgIdRef = useRef(0);

  // All WebSocket + audio pipeline refs
  const wsRef = useRef(null);
  const micStreamRef = useRef(null);
  const analyserCtxRef = useRef(null);
  const analyserRef = useRef(null);
  const analyserRafRef = useRef(null);
  const micProcCtxRef = useRef(null);
  const processorRef = useRef(null);
  const sendIntervalRef = useRef(null);
  const chunkBufferRef = useRef([]);
  const playbackCtxRef = useRef(null);
  const playbackQueueRef = useRef(Promise.resolve()); // sequential playback
  const streamingMsgIdRef = useRef(null); // tracks the currently streaming transcript message

  const isTranslating = appState === 'active' || appState === 'connecting';

  // --- PCM encode ---
  function encodeAudioChunk(float32) {
    const pcm16 = new Int16Array(float32.length);
    for (let i = 0; i < float32.length; i++) {
      const s = Math.max(-1, Math.min(1, float32[i]));
      pcm16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    const bytes = new Uint8Array(pcm16.buffer);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }

  // --- Play PCM audio sequentially ---
  function scheduleAudioChunk(base64Data) {
    playbackQueueRef.current = playbackQueueRef.current.then(async () => {
      try {
        const ctx = playbackCtxRef.current;
        if (!ctx) return; // safety: should have been created in startSession

        // iOS suspends AudioContext aggressively — always resume before play
        if (ctx.state === 'suspended') {
          await ctx.resume();
        }

        const bin = atob(base64Data);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const pcm16 = new Int16Array(bytes.buffer);
        const float32 = new Float32Array(pcm16.length);
        for (let i = 0; i < pcm16.length; i++) float32[i] = pcm16[i] / 32768;
        const buf = ctx.createBuffer(1, float32.length, 24000);
        buf.getChannelData(0).set(float32);
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.connect(ctx.destination);
        await new Promise((res) => { src.onended = res; src.start(); });
      } catch (e) {
        console.error('[Audio playback]', e);
      }
    });
  }

  // --- Start mic capture + analyser (for orb visuals) ---
  async function startMicCapture() {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, sampleRate: SAMPLE_RATE, channelCount: 1 },
    });
    micStreamRef.current = stream;

    // Analyser for orb animation
    const actx = new AudioContext();
    analyserCtxRef.current = actx;
    const analyser = actx.createAnalyser();
    analyser.fftSize = 512;
    analyser.smoothingTimeConstant = 0.7;
    actx.createMediaStreamSource(stream).connect(analyser);
    analyserRef.current = analyser;
    const data = new Uint8Array(analyser.fftSize);
    const tickAnalyser = () => {
      if (!analyserRef.current) return;
      analyserRef.current.getByteTimeDomainData(data);
      let sq = 0;
      for (let i = 0; i < data.length; i++) { const v = (data[i] / 128) - 1; sq += v * v; }
      audioLevelRef.current = Math.min(1, Math.sqrt(sq / data.length) * 5);
      analyserRafRef.current = requestAnimationFrame(tickAnalyser);
    };
    analyserRafRef.current = requestAnimationFrame(tickAnalyser);

    return stream;
  }

  // --- Setup ScriptProcessor pipeline for sending PCM ---
  function setupPCMPipeline(stream) {
    const ctx = new AudioContext({ sampleRate: SAMPLE_RATE });
    micProcCtxRef.current = ctx;
    const src = ctx.createMediaStreamSource(stream);
    const proc = ctx.createScriptProcessor(4096, 1, 1);
    processorRef.current = proc;
    proc.onaudioprocess = (e) => {
      chunkBufferRef.current.push(new Float32Array(e.inputBuffer.getChannelData(0)));
    };
    src.connect(proc);
    proc.connect(ctx.destination);

    sendIntervalRef.current = setInterval(() => {
      if (!chunkBufferRef.current.length || wsRef.current?.readyState !== WebSocket.OPEN) return;
      const total = chunkBufferRef.current.reduce((s, c) => s + c.length, 0);
      const merged = new Float32Array(total);
      let offset = 0;
      for (const c of chunkBufferRef.current) { merged.set(c, offset); offset += c.length; }
      chunkBufferRef.current = [];
      wsRef.current.send(JSON.stringify({ type: 'audio', data: encodeAudioChunk(merged) }));
    }, 100); // 100ms = minimal latency while still batching efficiently
  }

  // --- Stop everything ---
  const stoppingRef = useRef(false);
  const stopAll = useCallback(() => {
    // Guard against re-entrant calls (onclose + onerror both calling stopAll)
    if (stoppingRef.current) return;
    stoppingRef.current = true;

    clearInterval(sendIntervalRef.current); sendIntervalRef.current = null;
    cancelAnimationFrame(analyserRafRef.current); analyserRafRef.current = null;
    audioLevelRef.current = 0;

    processorRef.current?.disconnect(); processorRef.current = null;
    micProcCtxRef.current?.close().catch(() => {}); micProcCtxRef.current = null;
    analyserCtxRef.current?.close().catch(() => {}); analyserCtxRef.current = null;
    analyserRef.current = null;

    micStreamRef.current?.getTracks().forEach((t) => t.stop()); micStreamRef.current = null;
    chunkBufferRef.current = [];

    // Only send 'stop' if WebSocket is genuinely open
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      try { ws.send(JSON.stringify({ type: 'stop' })); } catch (_) {}
    }
    // Close WS after a tiny delay to let 'stop' message flush
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
      ws.close();
    }
    wsRef.current = null;

    playbackCtxRef.current?.close().catch(() => {}); playbackCtxRef.current = null;
    playbackQueueRef.current = Promise.resolve();

    setAppState('idle');
    // Reset guard after cleanup is fully done
    setTimeout(() => { stoppingRef.current = false; }, 100);
  }, []);

  // --- Start session ---
  const startSession = useCallback(async (srcLang, tgtLang) => {
    setAppState('connecting');
    console.log('[App] Starting session...', srcLang, '->', tgtLang);

    // Create playback AudioContext NOW during user gesture (tap/click).
    // MUST happen here — iOS Safari requires AudioContext creation inside a
    // user-initiated event handler, otherwise audio is silenced or routed
    // to the earpiece instead of speaker/headphones.
    if (!playbackCtxRef.current || playbackCtxRef.current.state === 'closed') {
      playbackCtxRef.current = new AudioContext({ sampleRate: 24000 });
    }
    // Force-resume in case iOS suspended it
    if (playbackCtxRef.current.state === 'suspended') {
      await playbackCtxRef.current.resume();
    }

    let stream;
    try {
      stream = await startMicCapture();
    } catch (e) {
      console.error('[App] Mic error:', e);
      setAppState('error');
      return;
    }

    // Append authentication token to the WebSocket connection
    const token = import.meta.env.VITE_APP_TOKEN || '';
    const ws = new WebSocket(`${PROXY_URL}?token=${token}`);
    wsRef.current = ws;

    ws.onopen = () => {
      console.log('[App] WS connected, sending start');
      ws.send(JSON.stringify({ type: 'start', sourceLang: srcLang, targetLang: tgtLang }));
    };

    ws.onmessage = (e) => {
      try {
        const msg = JSON.parse(e.data);
        console.log('[App] msg:', msg.type);
        if (msg.type === 'ready') {
          setAppState('active');
          setupPCMPipeline(stream);
        } else if (msg.type === 'transcript' && msg.text) {
          // Streaming: append fragment to the current in-progress message
          setTranscript((prev) => {
            const last = prev[prev.length - 1];
            if (last && last.id === streamingMsgIdRef.current) {
              // Append to existing streaming entry
              const updated = [...prev];
              updated[updated.length - 1] = { ...last, text: last.text + msg.text };
              return updated;
            } else {
              // First fragment of a new turn — create new entry
              streamingMsgIdRef.current = msgIdRef.current++;
              return [...prev, {
                id: streamingMsgIdRef.current,
                text: msg.text,
                targetLang: msg.targetLang || targetLang,
              }];
            }
          });
        } else if (msg.type === 'turnComplete') {
          // Lock in the current message, next transcript starts a new bubble
          streamingMsgIdRef.current = null;
        } else if (msg.type === 'audio') {
          scheduleAudioChunk(msg.data);
        } else if (msg.type === 'error') {
          console.error('[App] Proxy error:', msg.message);
          stopAll();
        } else if (msg.type === 'disconnected') {
          console.warn('[App] Server disconnected — check VPN / Gemini API access');
          stopAll();
        }
      } catch (err) { console.error('[App] msg parse error', err); }
    };

    ws.onerror = (e) => { console.error('[App] WS error', e); };
    ws.onclose = (e) => {
      console.log('[App] WS closed', e.code, e.reason);
      // Only auto-stop if the close wasn't initiated by us (i.e. user didn't click stop)
      if (wsRef.current === ws) {
        stopAll();
      }
    };
  }, [stopAll]);

  const handleOrbToggle = useCallback(() => {
    if (isSettingsOpen) return;
    if (isTranslating) {
      stopAll();
    } else {
      setTranscript([]);
      startSession(sourceLang, targetLang);
    }
  }, [isSettingsOpen, isTranslating, stopAll, startSession, sourceLang, targetLang]);

  const handleSwap = useCallback(() => { setSourceLang(targetLang); setTargetLang(sourceLang); }, [sourceLang, targetLang]);

  // Cleanup on unmount
  useEffect(() => stopAll, [stopAll]);

  return (
    <div id="app-root" className="flex-1 relative text-white flex flex-col" style={{ height: '100dvh' }}>
      {/* Ambient glow */}
      <div className="absolute top-1/4 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[500px] h-[500px] bg-[#22D3EE]/5 blur-[120px] rounded-full pointer-events-none" />
      <div className="absolute bottom-1/4 left-1/2 -translate-x-1/2 w-[400px] h-[400px] bg-[#0891B2]/8 blur-[100px] rounded-full pointer-events-none" />

      {/* Header */}
      <header className="flex-none w-full flex justify-between items-center px-6 pt-4 pb-2 z-10">
        <div className="flex flex-col">
          <span className="font-heading text-[10px] text-white/40 uppercase tracking-[0.25em]">Status</span>
          <span className="font-heading text-lg text-white/85 tracking-widest mt-0.5">
            {{ idle: 'READY', connecting: 'CONNECTING', active: 'TRANSLATING', error: 'ERROR' }[appState] ?? 'READY'}
          </span>
        </div>
        <button id="settings-open-btn" onClick={() => setIsSettingsOpen(true)}
          className="p-3 rounded-full bg-white/5 border border-white/10 hover:bg-white/10 transition-colors duration-200 cursor-pointer focus:outline-none focus:ring-2 focus:ring-[#22D3EE]/50 active:scale-95"
          aria-label="Open settings" style={{ WebkitTapHighlightColor: 'transparent' }}>
          <Settings className="w-5 h-5 text-white/75" />
        </button>
      </header>

      {/* Main */}
      <main className="flex-1 flex flex-col items-center justify-around z-10 overflow-hidden py-4">
        <div className="flex flex-col items-center gap-5">
          <TranslationOrb state={appState} audioLevelRef={audioLevelRef} onToggle={handleOrbToggle} />
          <StatusPill state={appState} />
        </div>
        <TranscriptList messages={transcript} isActive={appState === 'active'} />
      </main>

      <SettingsModal
        isOpen={isSettingsOpen} onClose={() => setIsSettingsOpen(false)}
        sourceLang={sourceLang} targetLang={targetLang}
        onSourceChange={setSourceLang} onTargetChange={setTargetLang}
        onSwap={handleSwap} isTranslating={isTranslating}
      />
    </div>
  );
}
