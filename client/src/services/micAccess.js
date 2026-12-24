/**
 * Microphone helpers shared by the Live Voice Coach and the meal dictation button.
 *
 * iPhone notes (why this exists):
 * - Safari only exposes `navigator.mediaDevices` on https pages. On plain http (for example a
 *   laptop's LAN address) it is undefined, which used to surface as "this browser does not support
 *   live audio" or as a misleading "microphone access denied".
 * - Home-screen web apps (standalone mode) can use the mic since iOS 13.4, but permission is kept
 *   under Settings > Safari, not under the site's Website Settings.
 * - The Capacitor iPhone app needs NSMicrophoneUsageDescription in Info.plist (CI adds it).
 */

const AUDIO_CONTEXT_CTOR =
  typeof window === 'undefined' ? undefined : window.AudioContext || window.webkitAudioContext;

export function getAudioContextCtor() {
  return AUDIO_CONTEXT_CTOR;
}

export function isIOS() {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  // iPadOS reports itself as a Mac; touch support tells them apart.
  return /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

export function isNativeApp() {
  if (typeof window === 'undefined') return false;
  try {
    return Boolean(window.Capacitor?.isNativePlatform?.());
  } catch {
    return false;
  }
}

export function isStandaloneWebApp() {
  if (typeof window === 'undefined') return false;
  if (window.navigator?.standalone === true) return true;
  try {
    return window.matchMedia?.('(display-mode: standalone)').matches ?? false;
  } catch {
    return false;
  }
}

/** Where the user should go to switch the mic back on, in their own words. */
export function micSettingsHint() {
  if (!isIOS()) {
    return 'Allow microphone access for this site in your browser settings (the icon next to the address bar), then try again.';
  }
  if (isNativeApp()) {
    return 'On iPhone open Settings > TrackFit and turn on Microphone, then try again.';
  }
  if (isStandaloneWebApp()) {
    return 'On iPhone open Settings > Apps > Safari > Microphone (Settings > Safari on older iOS) and choose Ask or Allow, then close and reopen TrackFit.';
  }
  return 'On iPhone tap the aA button in the Safari address bar > Website Settings > Microphone > Allow, then try again.';
}

/**
 * Returns null when the page can use the mic, otherwise a message saying why not.
 * Checks only what is knowable before asking for permission.
 */
export function micUnavailableReason({ needsAudioContext = false } = {}) {
  if (typeof window === 'undefined') return 'Microphone is not available here.';
  if (window.isSecureContext === false) {
    return 'The microphone only works when TrackFit is opened over https. Open your https TrackFit link (not an http:// or local network address) and try again, or type your meal instead.';
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    if (isNativeApp()) {
      return 'This copy of the TrackFit iPhone app cannot reach the microphone. Install the latest build (it needs iOS 14.3 or later), or use TrackFit in Safari for now.';
    }
    return 'This browser view cannot use the microphone. Open TrackFit in Safari or Chrome directly (not inside another app), or type your meal instead.';
  }
  if (needsAudioContext && !AUDIO_CONTEXT_CTOR) {
    return 'This browser cannot process live audio. Update iOS or your browser, or type your meal instead.';
  }
  return null;
}

/** Turns a getUserMedia / MediaRecorder failure into a message that says what to do. */
export function describeMicError(err) {
  const name = err?.name || '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return `Microphone access is blocked for TrackFit. ${micSettingsHint()}`;
  }
  if (name === 'SecurityError') {
    return 'The microphone is blocked on this page. Open TrackFit over https in Safari or Chrome and try again.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') {
    return 'No microphone was found. Check that one is connected, or type your meal instead.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') {
    return 'The microphone is busy. End any call or recording in another app, then try again.';
  }
  if (name === 'NotSupportedError') {
    return 'This browser cannot record audio here. Update iOS or your browser, or type your meal instead.';
  }
  return err?.message ? `Could not open the microphone: ${err.message}` : 'Could not open the microphone.';
}

/**
 * Opens the mic. Retries with plain `{ audio: true }` when the browser rejects the detailed
 * constraints (older iOS throws OverconstrainedError/TypeError on some of them).
 * Errors keep their DOMException name so `describeMicError` can explain them.
 */
export async function openMicrophone(audioConstraints) {
  const reason = micUnavailableReason();
  if (reason) {
    const error = new Error(reason);
    error.name = 'MicUnavailable';
    throw error;
  }
  if (audioConstraints && typeof audioConstraints === 'object') {
    try {
      return await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });
    } catch (err) {
      if (err?.name !== 'OverconstrainedError' && err?.name !== 'TypeError') throw err;
    }
  }
  return navigator.mediaDevices.getUserMedia({ audio: true });
}

/** Message for any mic failure, including the "unavailable" case raised by openMicrophone. */
export function micErrorMessage(err) {
  return err?.name === 'MicUnavailable' ? err.message : describeMicError(err);
}

/**
 * Safari 16.4+ Audio Session API: lets recording and playback share the speaker instead of
 * dropping playback to the quiet earpiece while the mic is open. No-op elsewhere.
 */
export function setAudioSessionType(type) {
  try {
    if (typeof navigator !== 'undefined' && navigator.audioSession) {
      navigator.audioSession.type = type;
    }
  } catch {
    // ignore: unsupported value or browser
  }
}

/**
 * Averages float samples down to `targetRate`. Gemini Live expects 16 kHz PCM; iPhones capture at
 * 44.1 or 48 kHz, so this cuts upload size by two thirds on mobile data. the carried position keeps the
 * fractional position across chunks so there is no drift between ScriptProcessor callbacks.
 */
export function createDownsampler(targetRate = 16000) {
  let position = 0; // fractional read position carried into the next chunk
  return function downsample(input, inputRate) {
    if (!inputRate || inputRate <= targetRate) return { samples: input, rate: inputRate || targetRate };
    const ratio = inputRate / targetRate;
    const out = [];
    let pos = position;
    while (pos + ratio <= input.length) {
      const start = Math.floor(pos);
      const end = Math.floor(pos + ratio);
      let sum = 0;
      for (let i = start; i < end; i += 1) sum += input[i];
      out.push(end > start ? sum / (end - start) : input[start]);
      pos += ratio;
    }
    position = pos - input.length;
    return { samples: Float32Array.from(out), rate: targetRate };
  };
}

/** Encodes mono float samples as a 16-bit PCM WAV blob. */
export function encodeWav(samples, sampleRate) {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const writeString = (offset, text) => {
    for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i));
  };
  writeString(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i += 1) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

const RECORDER_TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/aac'];

function pickRecorderType() {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') return '';
  return RECORDER_TYPES.find((type) => {
    try {
      return MediaRecorder.isTypeSupported(type);
    } catch {
      return false;
    }
  }) || '';
}

/**
 * Starts recording a short voice clip. Must be called from a tap so iOS lets the audio start.
 * Uses MediaRecorder when the browser has it (iOS 14.5+ records audio/mp4), and otherwise records
 * raw audio through Web Audio and returns a 16 kHz WAV.
 * Resolves to `{ stop(): Promise<Blob>, cancel() }`.
 */
export async function startVoiceClip() {
  // Create the fallback context before any await so iOS treats it as started by the tap.
  const useRecorder = typeof MediaRecorder !== 'undefined';
  const AudioCtx = AUDIO_CONTEXT_CTOR;
  let ctx = null;
  if (!useRecorder) {
    if (!AudioCtx) {
      const error = new Error('This browser cannot record audio. Update iOS or your browser, or type your meal instead.');
      error.name = 'MicUnavailable';
      throw error;
    }
    ctx = new AudioCtx();
    ctx.resume?.().catch(() => {});
  }

  let stream;
  try {
    stream = await openMicrophone({ echoCancellation: true, noiseSuppression: true, channelCount: 1 });
  } catch (err) {
    ctx?.close?.().catch(() => {});
    throw err;
  }
  const stopTracks = () => stream.getTracks().forEach((track) => track.stop());

  if (useRecorder) {
    const type = pickRecorderType();
    let recorder;
    try {
      recorder = type ? new MediaRecorder(stream, { mimeType: type }) : new MediaRecorder(stream);
    } catch {
      try {
        recorder = new MediaRecorder(stream);
      } catch (err) {
        stopTracks();
        throw err;
      }
    }
    const chunks = [];
    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) chunks.push(event.data);
    };
    try {
      recorder.start();
    } catch (err) {
      stopTracks();
      throw err;
    }
    return {
      stop: () =>
        new Promise((resolve) => {
          const finish = () => {
            stopTracks();
            const mimeType = recorder.mimeType || type || chunks[0]?.type || 'audio/mp4';
            resolve(new Blob(chunks, { type: mimeType }));
          };
          if (recorder.state === 'inactive') {
            finish();
            return;
          }
          recorder.onstop = finish;
          try {
            recorder.stop();
          } catch {
            finish();
          }
        }),
      cancel: () => {
        recorder.ondataavailable = null;
        recorder.onstop = null;
        try {
          if (recorder.state !== 'inactive') recorder.stop();
        } catch {
          // ignore
        }
        stopTracks();
      },
    };
  }

  // Web Audio fallback (older iOS web views without MediaRecorder).
  const source = ctx.createMediaStreamSource(stream);
  const processor = ctx.createScriptProcessor(4096, 1, 1);
  const silent = ctx.createGain();
  silent.gain.value = 0;
  const downsample = createDownsampler(16000);
  const parts = [];
  let total = 0;
  processor.onaudioprocess = (event) => {
    const { samples } = downsample(event.inputBuffer.getChannelData(0), event.inputBuffer.sampleRate);
    parts.push(samples);
    total += samples.length;
  };
  source.connect(processor);
  processor.connect(silent);
  silent.connect(ctx.destination);
  const rate = ctx.sampleRate > 16000 ? 16000 : ctx.sampleRate;

  const teardown = () => {
    processor.onaudioprocess = null;
    try {
      source.disconnect();
      processor.disconnect();
      silent.disconnect();
    } catch {
      // ignore
    }
    stopTracks();
    ctx.close?.().catch(() => {});
  };

  return {
    stop: async () => {
      teardown();
      const merged = new Float32Array(total);
      let offset = 0;
      for (const part of parts) {
        merged.set(part, offset);
        offset += part.length;
      }
      return encodeWav(merged, rate);
    },
    cancel: teardown,
  };
}
