import { useEffect, useRef, useCallback } from 'react';

/**
 * useAudioLevel — captures microphone volume in real time
 * using Web Audio API AnalyserNode.
 *
 * Returns a ref whose `.current` value is 0.0 ~ 1.0 (normalized RMS)
 * Updated every animation frame via requestAnimationFrame.
 * Does NOT trigger React re-renders — caller should read the ref directly via rAF.
 *
 * @param {boolean} active - whether to start capturing
 * @param {(level: number) => void} onLevel - callback with 0~1 audio level each frame
 */
export function useAudioLevel(active, onLevel) {
  const streamRef = useRef(null);
  const audioCtxRef = useRef(null);
  const analyserRef = useRef(null);
  const rafRef = useRef(null);
  const dataArrayRef = useRef(null);

  const stopCapture = useCallback(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    analyserRef.current = null;
    dataArrayRef.current = null;
  }, []);

  const startCapture = useCallback(async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,   // prevents AI audio feedback loop
          noiseSuppression: true,
          sampleRate: 16000,
          channelCount: 1,
        },
      });

      streamRef.current = stream;

      const ctx = new AudioContext({ sampleRate: 16000 });
      audioCtxRef.current = ctx;

      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.7;
      source.connect(analyser);
      analyserRef.current = analyser;

      const bufferLength = analyser.fftSize;
      dataArrayRef.current = new Uint8Array(bufferLength);

      const tick = () => {
        if (!analyserRef.current) return;
        analyserRef.current.getByteTimeDomainData(dataArrayRef.current);

        // Compute RMS from waveform data (0–255 centered at 128)
        let sumSquares = 0;
        for (let i = 0; i < dataArrayRef.current.length; i++) {
          const normalized = (dataArrayRef.current[i] / 128.0) - 1.0;
          sumSquares += normalized * normalized;
        }
        const rms = Math.sqrt(sumSquares / dataArrayRef.current.length);
        // Map to 0~1 with some boost so quiet speech still registers
        const level = Math.min(1.0, rms * 5);
        onLevel(level);
        rafRef.current = requestAnimationFrame(tick);
      };

      rafRef.current = requestAnimationFrame(tick);
      return stream; // return for audio pipeline use
    } catch (err) {
      console.error('[useAudioLevel] Mic access error:', err);
      return null;
    }
  }, [onLevel]);

  useEffect(() => {
    if (active) {
      startCapture();
    } else {
      stopCapture();
      onLevel(0);
    }
    return stopCapture;
  }, [active, startCapture, stopCapture, onLevel]);

  return { streamRef, audioCtxRef };
}
