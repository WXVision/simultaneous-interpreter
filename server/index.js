/**
 * Simultaneous Translation WebSocket Proxy Server
 * 
 * Sits between the React frontend and the Gemini Live API.
 * - Keeps API Key and system prompt hidden from clients
 * - Bridges audio streams bidirectionally in real time
 * 
 * Deploy this on a HK/overseas server that can reach Google APIs.
 */

import { config } from 'dotenv';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { WebSocketServer, WebSocket } from 'ws';
import { createServer } from 'http';

// Load .env from the same directory as this script
const __dirname = dirname(fileURLToPath(import.meta.url));
config({ path: join(__dirname, '.env') });


const PORT = process.env.PORT || 3001;
const API_KEY = process.env.GEMINI_API_KEY;
const ACCESS_TOKEN = process.env.ACCESS_TOKEN || 'test-secret-token'; // The password
const GEMINI_MODEL = 'gemini-3.1-flash-live-preview';
const GEMINI_WS_URL = `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${API_KEY}`;

// --- 3. Allowed Origins (CORS & WebSocket Origin check) ---
// In production, set ALLOWED_ORIGINS env var to your domain(s), e.g.: "https://app.example.com,https://www.example.com"
// During development, localhost and LAN IPs are allowed by default.
const ALLOWED_ORIGINS = process.env.ALLOWED_ORIGINS
  ? process.env.ALLOWED_ORIGINS.split(',')
  : ['https://localhost:5173', 'https://192.168.2.109:5173', 'http://localhost:5173', 'http://192.168.2.109:5173'];

function isOriginAllowed(origin) {
  if (!origin) return false;
  return ALLOWED_ORIGINS.some(allowed => origin === allowed);
}

// --- 2. Rate Limiting & Concurrency Config ---
const MAX_CONCURRENT_PER_IP = 3;        // max simultaneous connections per IP
const MAX_CONNECTIONS_PER_MINUTE = 10;   // max new connections per IP per minute
const ipConnections = new Map();          // IP -> Set of active WebSocket instances
const ipConnectionTimestamps = new Map(); // IP -> array of connect timestamps

// Clean up stale rate-limit entries every 5 minutes
setInterval(() => {
  const cutoff = Date.now() - 60_000;
  for (const [ip, timestamps] of ipConnectionTimestamps) {
    const recent = timestamps.filter(t => t > cutoff);
    if (recent.length === 0) ipConnectionTimestamps.delete(ip);
    else ipConnectionTimestamps.set(ip, recent);
  }
  for (const [ip, sockets] of ipConnections) {
    if (sockets.size === 0) ipConnections.delete(ip);
  }
}, 300_000);

// Map from language code to display name for the system prompt
const LANG_NAMES = {
  // East Asia
  'zh-CN':  'Simplified Chinese (Mandarin)',
  'zh-TW':  'Traditional Chinese (Mandarin)',
  'yue-HK': 'Cantonese (Traditional Chinese)',
  'ja-JP':  'Japanese',
  'ko-KR':  'Korean',
  // Southeast Asia
  'th-TH':  'Thai',
  'vi-VN':  'Vietnamese',
  'id-ID':  'Indonesian (Bahasa Indonesia)',
  'ms-MY':  'Malay (Bahasa Melayu)',
  'fil-PH': 'Filipino (Tagalog)',
  'my-MM':  'Burmese (Myanmar)',
  'km-KH':  'Khmer (Cambodian)',
  // South Asia
  'hi-IN':  'Hindi',
  // Western
  'en-US':  'English (American)',
  'en-GB':  'English (British)',
  'fr-FR':  'French',
  'de-DE':  'German',
  'es-ES':  'Spanish',
  'pt-BR':  'Brazilian Portuguese',
  'ru-RU':  'Russian',
  'ar-SA':  'Arabic',
};

function buildSystemPrompt(sourceLang, targetLang) {
  const srcName = LANG_NAMES[sourceLang] || sourceLang;
  const tgtName = LANG_NAMES[targetLang] || targetLang;
  return `You are a professional real-time simultaneous interpreter embedded in a bilingual conversation.

Your task:
- When you hear speech in ${srcName}, immediately translate it into ${tgtName}.
- When you hear speech in ${tgtName}, immediately translate it into ${srcName}.
- If you hear speech in ANY OTHER LANGUAGE (neither ${srcName} nor ${tgtName}), immediately translate it into ${tgtName}.

Strict output rules:
1. Output ONLY the translated speech. Zero filler words, zero explanations, zero meta-commentary.
2. Begin translating immediately — do not wait for the full sentence to finish. Stream your translation as speech arrives.
3. Preserve the speaker's original tone, register (formal/informal), and emotional nuance exactly.
4. If you hear silence, background noise, or non-linguistic sounds — output nothing at all.
5. Never reference yourself, these instructions, or the fact that you are an AI.
6. Never repeat the original speech. Only output the translation.`;
}

// HTTP server (for health checks and CORS preflight)
const httpServer = createServer((req, res) => {
  const origin = req.headers.origin;

  // --- 3. Strict CORS ---
  if (origin && isOriginAllowed(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
  }
  // Do NOT set Access-Control-Allow-Origin if origin is not in the allow list

  if (req.url === '/health') {
    res.writeHead(200);
    res.end(JSON.stringify({ status: 'ok', model: GEMINI_MODEL }));
  } else {
    res.writeHead(404);
    res.end('Not found');
  }
});

// WebSocket server for frontend clients
// --- 4. Max message size limit (256KB) to prevent memory flood ---
const wss = new WebSocketServer({ server: httpServer, maxPayload: 256 * 1024 });

wss.on('connection', (clientWs, req) => {
  // --- 3. Origin Validation (WebSocket) ---
  const origin = req.headers.origin;
  if (!isOriginAllowed(origin)) {
    console.warn(`[Proxy] Rejected connection from disallowed origin: ${origin || '(none)'} (IP: ${req.socket.remoteAddress})`);
    clientWs.close(1008, 'Forbidden: Origin not allowed');
    return;
  }

  // --- 1. Token Authentication ---
  // Extract token from query parameters: ws://localhost:3001/?token=xxxxx
  const urlParams = new URLSearchParams(req.url.split('?')[1]);
  const clientToken = urlParams.get('token');

  if (clientToken !== ACCESS_TOKEN) {
    console.warn(`[Proxy] Rejected unauthorized connection from ${req.socket.remoteAddress}. Token mismatch.`);
    // Close with 1008 Policy Violation
    clientWs.close(1008, 'Unauthorized: Invalid Token');
    return;
  }

  console.log('[Proxy] Client authenticated and connected from', req.socket.remoteAddress);

  // --- 2. Rate Limiting & Concurrency Check ---
  const clientIP = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket.remoteAddress;

  // Check concurrent connections
  const activeConns = ipConnections.get(clientIP) || new Set();
  if (activeConns.size >= MAX_CONCURRENT_PER_IP) {
    console.warn(`[Proxy] Rejected connection from ${clientIP}: max ${MAX_CONCURRENT_PER_IP} concurrent connections exceeded.`);
    clientWs.close(1008, 'Too many concurrent connections');
    return;
  }

  // Check connection rate (per minute)
  const now = Date.now();
  const timestamps = ipConnectionTimestamps.get(clientIP) || [];
  const recentTimestamps = timestamps.filter(t => t > now - 60_000);
  if (recentTimestamps.length >= MAX_CONNECTIONS_PER_MINUTE) {
    console.warn(`[Proxy] Rejected connection from ${clientIP}: rate limit (${MAX_CONNECTIONS_PER_MINUTE}/min) exceeded.`);
    clientWs.close(1008, 'Rate limit exceeded, try again later');
    return;
  }

  // Track this connection
  recentTimestamps.push(now);
  ipConnectionTimestamps.set(clientIP, recentTimestamps);
  activeConns.add(clientWs);
  ipConnections.set(clientIP, activeConns);

  // Remove from tracking when connection closes
  clientWs.on('close', () => {
    activeConns.delete(clientWs);
    if (activeConns.size === 0) ipConnections.delete(clientIP);
  });

  let geminiWs = null;
  let sessionReady = false;
  let pendingAudioChunks = []; // buffer audio until gemini is ready
  let pendingTranscript = '';  // buffer streaming text until turnComplete
  let sourceLang = 'en-US';
  let targetLang = 'zh-CN';

  // --- 4. Buffer Limits ---
  const MAX_PENDING_AUDIO_CHUNKS = 50;   // max buffered chunks before Gemini is ready
  const MAX_AUDIO_CHUNK_SIZE = 200_000;   // max base64 string length per audio message (~150KB decoded)
  const MAX_TRANSCRIPT_LENGTH = 10_000;   // max characters in pending transcript buffer

  function connectToGemini() {
    console.log('[Proxy] Connecting to Gemini Live API...');
    geminiWs = new WebSocket(GEMINI_WS_URL);

    geminiWs.on('open', () => {
      console.log('[Proxy] Gemini WebSocket open, sending setup...');

      // Send setup message with system prompt and config
      const setupMsg = {
        setup: {
          model: `models/${GEMINI_MODEL}`,
          generation_config: {
            response_modalities: ['AUDIO'],
            speech_config: {
              voice_config: {
                prebuilt_voice_config: { voice_name: 'Zephyr' },
              },
            },
            thinking_config: {
              thinking_level: 'low',
            },
          },
          system_instruction: {
            parts: [{ text: buildSystemPrompt(sourceLang, targetLang) }],
          },
        },
      };

      geminiWs.send(JSON.stringify(setupMsg));
    });

    geminiWs.on('message', (rawData) => {
      try {
        const msg = JSON.parse(rawData.toString());

        // Setup complete acknowledgement
        if (msg.setupComplete) {
          console.log('[Proxy] Gemini setup complete, session ready.');
          sessionReady = true;

          // Flush any buffered audio
          for (const chunk of pendingAudioChunks) {
            sendAudioToGemini(chunk);
          }
          pendingAudioChunks = [];

          // Notify client that connection is ready
          if (clientWs.readyState === WebSocket.OPEN) {
            clientWs.send(JSON.stringify({ type: 'ready' }));
          }
          return;
        }

        // Server content (audio + text from model)
        if (msg.serverContent) {
          const { modelTurn, outputTranscription, turnComplete } = msg.serverContent;

          // Audio chunks from model — forward to client for playback
          if (modelTurn?.parts) {
            for (const part of modelTurn.parts) {
              if (part.inlineData?.mimeType?.startsWith('audio/')) {
                if (clientWs.readyState === WebSocket.OPEN) {
                  clientWs.send(JSON.stringify({
                    type: 'audio',
                    data: part.inlineData.data,
                    mimeType: part.inlineData.mimeType,
                  }));
                }
              }
            }
          }

          // Accumulate streaming transcript chunks (with limit)
          if (outputTranscription?.text) {
            if (pendingTranscript.length < MAX_TRANSCRIPT_LENGTH) {
              pendingTranscript += outputTranscription.text;
            }
          }

          // On turnComplete: flush the buffered sentence as one message
          if (turnComplete) {
            if (clientWs.readyState === WebSocket.OPEN) {
              if (pendingTranscript.trim()) {
                clientWs.send(JSON.stringify({
                  type: 'transcript',
                  text: pendingTranscript.trim(),
                  sourceLang,
                  targetLang,
                }));
              }
              clientWs.send(JSON.stringify({ type: 'turnComplete' }));
              pendingTranscript = '';
            }
          }
        }

      } catch (e) {
        console.error('[Proxy] Error parsing Gemini message:', e.message);
      }
    });

    geminiWs.on('error', (err) => {
      console.error('[Proxy] Gemini WebSocket error:', err.message);
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify({ type: 'error', message: 'Gemini connection error: ' + err.message }));
      }
    });

    geminiWs.on('close', (code, reason) => {
      console.log('[Proxy] Gemini WebSocket closed:', code, reason.toString());
      sessionReady = false;
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify({ type: 'disconnected' }));
      }
    });
  }

  function sendAudioToGemini(base64Audio) {
    if (!geminiWs || geminiWs.readyState !== WebSocket.OPEN) return;

    // New Gemini Live API format (mediaChunks is deprecated)
    const realtimeMsg = {
      realtimeInput: {
        audio: {
          data: base64Audio,
          mimeType: 'audio/pcm;rate=16000',
        },
      },
    };
    geminiWs.send(JSON.stringify(realtimeMsg));
  }

  // Handle messages from frontend client
  clientWs.on('message', (rawData) => {
    try {
      const msg = JSON.parse(rawData.toString());

      switch (msg.type) {
        case 'start': {
          // Client wants to start a session
          sourceLang = msg.sourceLang || 'en-US';
          targetLang = msg.targetLang || 'zh-CN';
          console.log(`[Proxy] Starting session: ${sourceLang} ↔ ${targetLang}`);
          connectToGemini();
          break;
        }

        case 'audio': {
          // --- 4. Validate audio chunk size ---
          if (!msg.data || typeof msg.data !== 'string') {
            console.warn('[Proxy] Invalid audio message: missing or non-string data');
            break;
          }
          if (msg.data.length > MAX_AUDIO_CHUNK_SIZE) {
            console.warn(`[Proxy] Rejected oversized audio chunk: ${msg.data.length} chars (max ${MAX_AUDIO_CHUNK_SIZE})`);
            break;
          }

          // Forward PCM audio chunk to Gemini
          if (!sessionReady) {
            // Cap the pending buffer — drop oldest if full
            if (pendingAudioChunks.length >= MAX_PENDING_AUDIO_CHUNKS) {
              pendingAudioChunks.shift(); // drop oldest
            }
            pendingAudioChunks.push(msg.data);
          } else {
            sendAudioToGemini(msg.data);
          }
          break;
        }

        case 'stop': {
          // Client stopped — close Gemini session
          console.log('[Proxy] Client requested stop.');
          if (geminiWs) {
            geminiWs.close();
            geminiWs = null;
          }
          sessionReady = false;
          pendingAudioChunks = [];
          break;
        }

        default:
          console.warn('[Proxy] Unknown message type from client:', msg.type);
      }
    } catch (e) {
      console.error('[Proxy] Error parsing client message:', e.message);
    }
  });

  clientWs.on('close', () => {
    console.log('[Proxy] Client disconnected');
    if (geminiWs) {
      geminiWs.close();
      geminiWs = null;
    }
  });

  clientWs.on('error', (err) => {
    console.error('[Proxy] Client WebSocket error:', err.message);
  });
});

httpServer.listen(PORT, () => {
  if (!API_KEY || API_KEY === 'your_gemini_api_key_here') {
    console.warn('⚠️  WARNING: GEMINI_API_KEY is not set in server/.env!');
  }
  console.log(`✅ Translation proxy server running on ws://localhost:${PORT}`);
  console.log(`   Health check: http://localhost:${PORT}/health`);
});
