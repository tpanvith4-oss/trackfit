import { useCallback, useEffect, useRef, useState } from 'react';
import { getAuthToken } from '../../api/authSession.js';
import { getLiveWsUrl } from '../../api/foodApi.js';
import { AudioWaveIcon, CheckIcon, MicIcon, MicOffIcon, SpinnerIcon, SquareStopIcon, UserIcon } from '../../components/icons.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Input } from '../../components/ui/Field.jsx';
import { ErrorMessage } from '../../components/ui/StatusMessage.jsx';
import { VOICE_DRAFTS_ANCHOR_ID, mealTypeLabel, toVoiceDraft } from './VoiceMealDrafts.jsx';
import {
  createDownsampler,
  getAudioContextCtor,
  micErrorMessage,
  micUnavailableReason,
  openMicrophone,
  setAudioSessionType,
} from '../../services/micAccess.js';

// Gemini Live's native input rate. Phones capture at 44.1/48 kHz, so we downsample before sending.
const LIVE_INPUT_RATE = 16000;

function float32ToPcm16Base64(float32Array) {
  const buffer = new ArrayBuffer(float32Array.length * 2);
  const view = new DataView(buffer);
  for (let i = 0; i < float32Array.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, float32Array[i]));
    view.setInt16(i * 2, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
  }
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function pcm16Base64ToFloat32(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const view = new DataView(bytes.buffer);
  const samples = Math.floor(bytes.byteLength / 2);
  const out = new Float32Array(samples);
  for (let i = 0; i < samples; i += 1) {
    out[i] = view.getInt16(i * 2, true) / 0x8000;
  }
  return out;
}

/**
 * Real-time bidirectional voice nutrition coach powered by Gemini Live API (gemini-3.8-live).
 * Streams 16 kHz PCM mic audio to the server WebSocket and plays back 24 kHz PCM responses gaplessly.
 * One AudioContext (created inside the Start tap) handles both directions: iOS Safari and the
 * iPhone app web view are unreliable with two contexts or a fixed 24 kHz context while the mic is open.
 * This card shows only the conversation. When the coach stages a meal via tool calling,
 * `onMealDraft` hands it to Log a meal, which lists the foods by meal time for recording, and the
 * chat gets a one-line note pointing there.
 */
const EXAMPLE_PROMPTS = [
  'For breakfast I had 2 rotis and a vegetable curry',
  'How much protein do I have left today?',
  'Lunch was 150 g rice, dal and curd',
];

export function LiveVoiceCoach({ onMealDraft }) {
  const [status, setStatus] = useState('idle'); // 'idle' | 'connecting' | 'live'
  const [muted, setMuted] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [error, setError] = useState(null);
  const [messages, setMessages] = useState([]);
  const [textInput, setTextInput] = useState('');
  const [coachSpeaking, setCoachSpeaking] = useState(false);
  const chatRef = useRef(null);

  const wsRef = useRef(null);
  const audioCtxRef = useRef(null);
  const streamRef = useRef(null);
  const processorRef = useRef(null);
  const mutedRef = useRef(false);
  const nextStartTimeRef = useRef(0);
  const activeSourcesRef = useRef(new Set());
  const onMealDraftRef = useRef(onMealDraft);
  onMealDraftRef.current = onMealDraft;

  const stopOutputPlayback = useCallback(() => {
    for (const src of activeSourcesRef.current) {
      try {
        src.stop();
      } catch {
        // ignore already-stopped sources
      }
    }
    activeSourcesRef.current.clear();
    setCoachSpeaking(false);
    if (audioCtxRef.current) {
      nextStartTimeRef.current = audioCtxRef.current.currentTime;
    }
  }, []);

  const scheduleOutputAudio = useCallback((base64Pcm) => {
    const ctx = audioCtxRef.current;
    if (!ctx) return;
    if (ctx.state !== 'running') {
      ctx.resume().catch(() => {});
    }
    const samples = pcm16Base64ToFloat32(base64Pcm);
    if (samples.length === 0) return;

    const audioBuffer = ctx.createBuffer(1, samples.length, 24000);
    audioBuffer.copyToChannel(samples, 0);

    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(ctx.destination);

    const now = ctx.currentTime;
    const startAt = Math.max(now + 0.01, nextStartTimeRef.current);
    nextStartTimeRef.current = startAt + audioBuffer.duration;

    activeSourcesRef.current.add(source);
    setCoachSpeaking(true);
    source.onended = () => {
      activeSourcesRef.current.delete(source);
      if (activeSourcesRef.current.size === 0) setCoachSpeaking(false);
    };
    source.start(startAt);
  }, []);

  const disconnect = useCallback(() => {
    stopOutputPlayback();
    try {
      processorRef.current?.disconnect();
    } catch {}
    processorRef.current = null;

    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }

    if (audioCtxRef.current) {
      const ctx = audioCtxRef.current;
      audioCtxRef.current = null;
      ctx.onstatechange = null;
      ctx.close?.().catch(() => {});
    }
    setAudioSessionType('auto');

    if (wsRef.current) {
      const ws = wsRef.current;
      wsRef.current = null;
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close();
      }
    }

    setStatus('idle');
    setMicLevel(0);
    setMuted(false);
    mutedRef.current = false;
  }, [stopOutputPlayback]);

  useEffect(() => () => disconnect(), [disconnect]);

  const appendTranscript = useCallback((role, chunk) => {
    const clean = chunk ?? '';
    if (!clean) return;
    setMessages((prev) => {
      const last = prev[prev.length - 1];
      if (last && last.role === role && !last.finalized) {
        return [...prev.slice(0, -1), { ...last, text: `${last.text}${clean}` }];
      }
      return [...prev.slice(-39), { id: `${Date.now()}-${Math.random()}`, role, text: clean, finalized: false }];
    });
  }, []);

  const appendSystem = useCallback((text, extra = {}) => {
    setMessages((prev) => [
      ...prev.map((m) => (m.finalized ? m : { ...m, finalized: true })),
      { id: `${Date.now()}-${Math.random()}`, role: 'system', text, finalized: true, ...extra },
    ]);
  }, []);

  // Keep the newest line in view inside the chat box (never scrolls the page itself).
  useEffect(() => {
    const el = chatRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, coachSpeaking]);

  const finalizeTurns = useCallback(() => {
    setMessages((prev) => prev.map((m) => (m.finalized ? m : { ...m, finalized: true })));
  }, []);

  const startSession = useCallback(async () => {
    if (status !== 'idle') return;
    setError(null);
    setMessages([]);
    setStatus('connecting');

    // The audio context must be created inside the tap itself: iOS Safari and the iPhone app keep
    // a context created after an `await` suspended, which left the mic silent and the coach mute.
    const unavailable = micUnavailableReason({ needsAudioContext: true });
    if (unavailable) {
      setError(new Error(unavailable));
      setStatus('idle');
      return;
    }
    const AudioCtx = getAudioContextCtor();
    let audioCtx;
    try {
      // Native rate: Firefox and some WebViews refuse to connect a mic stream to a context running
      // at another rate. Gemini's 24 kHz replies are resampled by Web Audio on playback.
      audioCtx = new AudioCtx();
    } catch (ctxErr) {
      console.error('[live] AudioContext failed', ctxErr);
      setError(new Error('Could not start audio on this device. Close other apps using audio and try again.'));
      setStatus('idle');
      return;
    }
    audioCtxRef.current = audioCtx;
    audioCtx.resume?.().catch(() => {});
    // iOS: keep the coach on the loudspeaker while the mic is open (Safari 16.4+).
    setAudioSessionType('play-and-record');
    // iOS pauses ("interrupts") audio for calls, Siri or when the app goes to the background.
    audioCtx.onstatechange = () => {
      if (audioCtxRef.current !== audioCtx) return;
      if (audioCtx.state !== 'running' && audioCtx.state !== 'closed' && document.visibilityState === 'visible') {
        audioCtx.resume?.().catch(() => {});
      }
    };
    nextStartTimeRef.current = audioCtx.currentTime;

    let gotReady = false;
    let reportedError = false;
    const fail = (message) => {
      if (reportedError) return;
      reportedError = true;
      setError(new Error(message));
      disconnect();
    };

    try {
      const token = await getAuthToken();
      if (!token) throw new Error('Sign in first to start a live voice session.');

      let stream;
      try {
        stream = await openMicrophone({ echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 });
      } catch (micErr) {
        console.warn('[live] getUserMedia failed', micErr);
        throw new Error(micErrorMessage(micErr));
      }
      if (audioCtxRef.current !== audioCtx) {
        // The user pressed End while we were waiting for the mic.
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = stream;
      // Opening the mic switches the iOS audio session, which can suspend a running context.
      audioCtx.resume?.().catch(() => {});

      const ws = new WebSocket(getLiveWsUrl(token, { tz: new Date().getTimezoneOffset() }));
      wsRef.current = ws;

      const startMicStreaming = () => {
        const source = audioCtx.createMediaStreamSource(stream);
        const processor = audioCtx.createScriptProcessor(4096, 1, 1);
        // The processor must reach the destination to run, but through a muted gain so the mic
        // is never echoed back out of the speaker.
        const silent = audioCtx.createGain();
        silent.gain.value = 0;
        const downsample = createDownsampler(LIVE_INPUT_RATE);

        processor.onaudioprocess = (audioEvent) => {
          if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
          const channel = audioEvent.inputBuffer.getChannelData(0);
          if (mutedRef.current) {
            setMicLevel(0);
            return;
          }
          let sumSq = 0;
          for (let i = 0; i < channel.length; i += 1) {
            sumSq += channel[i] * channel[i];
          }
          const rms = Math.sqrt(sumSq / channel.length);
          setMicLevel(Math.min(1, rms * 5.5));
          const { samples, rate } = downsample(channel, audioEvent.inputBuffer.sampleRate || audioCtx.sampleRate);
          if (samples.length === 0) return;
          wsRef.current.send(JSON.stringify({ type: 'audio', rate: Math.round(rate), data: float32ToPcm16Base64(samples) }));
        };

        source.connect(processor);
        processor.connect(silent);
        silent.connect(audioCtx.destination);
        processorRef.current = {
          disconnect: () => {
            processor.onaudioprocess = null;
            for (const node of [source, processor, silent]) {
              try {
                node.disconnect();
              } catch {
                // already disconnected
              }
            }
          },
        };
      };

      ws.onmessage = (event) => {
        let msg;
        try {
          msg = JSON.parse(event.data);
        } catch {
          return;
        }
        if (msg.type === 'ready') {
          gotReady = true;
          setStatus('live');
          try {
            startMicStreaming();
          } catch (audioErr) {
            console.error('[live] Mic streaming failed', audioErr);
            fail('Could not stream your microphone. Try again, or type your meal below.');
          }
        } else if (msg.type === 'audio' && msg.data) {
          scheduleOutputAudio(msg.data);
        } else if (msg.type === 'input_transcript' && msg.text) {
          appendTranscript('user', msg.text);
        } else if (msg.type === 'output_transcript' && msg.text) {
          appendTranscript('coach', msg.text);
        } else if (msg.type === 'turn_complete') {
          finalizeTurns();
        } else if (msg.type === 'interrupted') {
          stopOutputPlayback();
          finalizeTurns();
        } else if (msg.type === 'meal_draft' && msg.draft) {
          const preview = toVoiceDraft(msg.draft);
          const foods = preview.items.map((item) => item.name).join(', ') || preview.mealTitle;
          appendSystem(`${mealTypeLabel(preview.mealType)} added to Log a meal: ${foods}`, { meal: true });
          onMealDraftRef.current?.(msg.draft);
        } else if (msg.type === 'notice' && msg.message) {
          appendSystem(msg.message);
        } else if (msg.type === 'error') {
          fail(msg.message || 'Voice session error.');
        } else if (msg.type === 'closed') {
          disconnect();
        }
      };

      ws.onerror = () => {
        // A close event always follows; report there so we can tell auth failures apart.
      };

      ws.onclose = (event) => {
        if (wsRef.current !== ws) return;
        if (!gotReady && !reportedError) {
          fail(
            event.code === 1006
              ? 'Could not reach the voice coach server. If the server was asleep, wait a few seconds and try again.'
              : 'The voice coach closed the connection before it started. Sign in again and retry.',
          );
          return;
        }
        disconnect();
      };
    } catch (err) {
      fail(err instanceof Error ? err.message : 'Microphone permission or Live session failed.');
    }
  }, [appendSystem, appendTranscript, disconnect, finalizeTurns, scheduleOutputAudio, status, stopOutputPlayback]);

  const toggleMute = () => {
    mutedRef.current = !mutedRef.current;
    setMuted(mutedRef.current);
  };

  const sendText = (text) => {
    const clean = text.trim();
    if (!clean || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return false;
    wsRef.current.send(JSON.stringify({ type: 'text', text: clean }));
    setMessages((prev) => [
      ...prev.slice(-39).map((m) => (m.finalized ? m : { ...m, finalized: true })),
      { id: `${Date.now()}`, role: 'user', text: clean, finalized: true },
    ]);
    return true;
  };

  const handleSendText = (event) => {
    event.preventDefault();
    if (sendText(textInput)) setTextInput('');
  };

  const handleEnd = () => disconnect();

  const showMealDrafts = () => {
    document.getElementById(VOICE_DRAFTS_ANCHOR_ID)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const isLive = status === 'live';
  const isConnecting = status === 'connecting';
  const showChat = isLive || isConnecting || messages.length > 0;
  const statusLabel = isConnecting
    ? 'Connecting'
    : isLive
      ? muted
        ? 'Mic muted'
        : coachSpeaking
          ? 'Coach speaking'
          : 'Listening'
      : null;

  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <span
            className={`mt-0.5 inline-flex size-9 shrink-0 items-center justify-center rounded-full ${
              isLive ? 'bg-brand-500/20 text-brand-300' : 'bg-slate-800 text-slate-300'
            }`}
          >
            <AudioWaveIcon className={`size-4 ${isLive && coachSpeaking ? 'animate-pulse' : ''}`} />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-slate-100">Live Voice Nutrition Coach</span>
              {statusLabel && (
                <span
                  role="status"
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                    isLive && !muted
                      ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                      : 'border-slate-700 bg-slate-800/80 text-slate-300'
                  }`}
                >
                  <span className={`size-1.5 rounded-full ${isLive && !muted ? 'animate-pulse bg-emerald-400' : 'bg-slate-500'}`} />
                  {statusLabel}
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs text-slate-400">
              Talk about what you ate. The meals you mention appear in Log a meal below.
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {isLive && (
            <button
              type="button"
              onClick={toggleMute}
              aria-label={muted ? 'Unmute microphone' : 'Mute microphone'}
              className={`inline-flex size-9 items-center justify-center rounded-xl border transition ${
                muted
                  ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                  : 'border-slate-700 bg-slate-950/70 text-slate-200 hover:border-slate-500'
              }`}
            >
              {muted ? <MicOffIcon className="size-4" /> : <MicIcon className="size-4" />}
            </button>
          )}

          {status === 'idle' ? (
            <Button type="button" onClick={startSession} className="px-3.5 py-2 text-xs">
              <MicIcon className="size-3.5" />
              {messages.length > 0 ? 'Start again' : 'Start Live'}
            </Button>
          ) : (
            <Button
              type="button"
              variant="secondary"
              onClick={handleEnd}
              disabled={isConnecting}
              className="border-rose-500/40 bg-rose-500/15 px-3 py-2 text-xs text-rose-200 hover:bg-rose-500/25"
            >
              {isConnecting ? <SpinnerIcon className="size-3.5" /> : <SquareStopIcon className="size-3.5" />}
              {isConnecting ? 'Connecting…' : 'End'}
            </Button>
          )}
        </div>
      </div>

      {showChat && (
        <div className="animate-fade-in overflow-hidden rounded-2xl border border-slate-800 bg-slate-950/70">
          <div
            ref={chatRef}
            className="h-72 space-y-3 overflow-y-auto overscroll-contain px-3 py-3"
            aria-live="polite"
            aria-label="Conversation with the voice coach"
          >
            {messages.length === 0 && (
              <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
                <p className="text-sm text-slate-300">
                  {isConnecting ? 'Connecting to your coach…' : 'Listening. Tell me what you ate, or try one of these:'}
                </p>
                {isLive && (
                  <div className="flex flex-col gap-2">
                    {EXAMPLE_PROMPTS.map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        onClick={() => sendText(prompt)}
                        className="rounded-full border border-slate-700 bg-slate-900/80 px-3 py-1.5 text-xs text-slate-200 transition hover:border-brand-500/60 hover:text-brand-300"
                      >
                        “{prompt}”
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {messages.map((m) => {
              if (m.role === 'system') {
                return (
                  <div key={m.id} className="flex justify-center">
                    {m.meal ? (
                      <button
                        type="button"
                        onClick={showMealDrafts}
                        className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-brand-500/40 bg-brand-500/10 px-3 py-1 text-xs text-brand-300 transition hover:bg-brand-500/20"
                      >
                        <CheckIcon className="size-3.5 shrink-0" />
                        <span className="truncate">{m.text}</span>
                      </button>
                    ) : (
                      <span className="rounded-full bg-slate-800/80 px-3 py-1 text-xs text-slate-400">{m.text}</span>
                    )}
                  </div>
                );
              }
              const isUser = m.role === 'user';
              return (
                <div key={m.id} className={`flex items-end gap-2 ${isUser ? 'justify-end' : 'justify-start'}`}>
                  {!isUser && (
                    <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-brand-500/20 text-brand-300">
                      <AudioWaveIcon className="size-3.5" />
                    </span>
                  )}
                  <div
                    className={`max-w-[80%] rounded-2xl px-3.5 py-2 text-sm leading-relaxed ${
                      isUser
                        ? 'rounded-br-md bg-brand-500 text-slate-950'
                        : 'rounded-bl-md border border-slate-700/70 bg-slate-900 text-slate-100'
                    } ${m.finalized ? '' : 'opacity-90'}`}
                  >
                    {m.text}
                    {!m.finalized && <span className="ml-0.5 inline-block h-3.5 w-1 animate-pulse rounded-sm bg-current align-middle opacity-60" />}
                  </div>
                  {isUser && (
                    <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-slate-800 text-slate-300">
                      <UserIcon className="size-3.5" />
                    </span>
                  )}
                </div>
              );
            })}

            {isLive && coachSpeaking && messages[messages.length - 1]?.role !== 'coach' && (
              <div className="flex items-end gap-2">
                <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-brand-500/20 text-brand-300">
                  <AudioWaveIcon className="size-3.5" />
                </span>
                <div className="flex gap-1 rounded-2xl rounded-bl-md border border-slate-700/70 bg-slate-900 px-3.5 py-3">
                  {[0, 150, 300].map((delay) => (
                    <span key={delay} className="size-1.5 animate-bounce rounded-full bg-slate-400" style={{ animationDelay: `${delay}ms` }} />
                  ))}
                </div>
              </div>
            )}

            {status === 'idle' && messages.length > 0 && (
              <div className="flex justify-center">
                <span className="rounded-full bg-slate-800/80 px-3 py-1 text-xs text-slate-400">Session ended</span>
              </div>
            )}
          </div>

          {isLive && (
            <div className="space-y-2 border-t border-slate-800 bg-slate-900/60 px-3 py-2.5">
              <div className="flex items-center gap-2" aria-hidden="true">
                <MicIcon className={`size-3.5 shrink-0 ${muted ? 'text-amber-300' : 'text-brand-400'}`} />
                <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-800">
                  <div
                    className="h-full rounded-full bg-brand-400 transition-[width] duration-75"
                    style={{ width: `${Math.round((muted ? 0 : micLevel) * 100)}%` }}
                  />
                </div>
              </div>
              <form onSubmit={handleSendText} className="flex gap-2">
                <Input
                  value={textInput}
                  onChange={(e) => setTextInput(e.target.value)}
                  placeholder="Type to the coach instead…"
                  enterKeyHint="send"
                  className="py-2 text-base sm:text-sm"
                />
                <Button type="submit" variant="secondary" className="shrink-0 px-3.5 py-2 text-sm" disabled={!textInput.trim()}>
                  Send
                </Button>
              </form>
            </div>
          )}
        </div>
      )}

      <ErrorMessage error={error} />
    </div>
  );
}
