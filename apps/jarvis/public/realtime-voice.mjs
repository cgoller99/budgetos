/** Browser side of a metered speech-to-speech session. The server mints the short-lived token. */

export function downsampleToPcm16(samples, fromRate, toRate = 24000) {
  const input = samples?.length ? samples : new Float32Array();
  const sourceRate = Number(fromRate) || toRate;
  const step = sourceRate / toRate;
  const length = Math.max(0, Math.floor(input.length / step));
  const pcm = new Int16Array(length);
  for (let index = 0; index < length; index += 1) {
    const sample = Math.max(-1, Math.min(1, input[Math.floor(index * step)] || 0));
    pcm[index] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
  }
  return pcm;
}

export function pcm16Base64(pcm) {
  const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  let binary = "";
  for (let index = 0; index < bytes.length; index += 1) binary += String.fromCharCode(bytes[index]);
  return btoa(binary);
}

/** How long after the owner starts speaking that audio from the cancelled response is dropped. A new reply cannot begin before they finish, so this never clips a real one. */
export const INTERRUPT_GUARD_MS = 700;

function usageOf(event) {
  return event?.usage || event?.response?.usage || null;
}

export function createRealtimeClient({
  session,
  openSocket,
  now = () => Date.now(),
  play,
  capture,
  onEvent,
  onStop,
  onSegment,
  schedule = setTimeout,
  cancel = clearTimeout,
}) {
  let socket = null;
  let closed = false;
  let timer = null;
  let assistant = "";
  let user = "";
  let usage = null;
  let segmentStarted = now();
  let active = session;
  let capturing = false;
  let assistantSpeaking = false;
  let renewRequested = false;
  let renewHolds = 0;
  let generation = 0;
  let quickCloses = 0;
  let segments = 0;
  let discardAudioUntil = 0;

  const summary = reason => ({
    reason,
    id: active?.id || "",
    durationMs: Math.max(0, now() - segmentStarted),
    userText: user.trim().slice(0, 2000),
    assistantText: assistant.trim().slice(0, 4000),
    usage,
  });

  function arm() {
    if (timer) cancel(timer);
    const maxMs = Number(active?.maxMs) || 120000;
    timer = schedule(() => requestRenew(), Math.max(20000, maxMs - 8000));
  }

  function requestRenew() {
    if (closed) return;
    renewRequested = true;
    renewHolds = 0;
    pumpRenew();
  }

  function pumpRenew() {
    if (closed || !renewRequested) return;
    if (assistantSpeaking && renewHolds < 3) {
      renewHolds += 1;
      timer = schedule(() => pumpRenew(), 4000);
      return;
    }
    renewRequested = false;
    const result = summary("renew");
    generation += 1;
    const previous = socket;
    socket = null;
    try { previous?.close(); } catch { /* already closed */ }
    Promise.resolve(typeof onSegment === "function" ? onSegment(result) : null).then(next => {
      if (closed) return;
      if (!next?.url || !next?.sessionConfig) {
        finish("ceiling");
        return;
      }
      assistant = "";
      user = "";
      usage = null;
      assistantSpeaking = false;
      segmentStarted = now();
      active = next;
      connect();
    }).catch(() => {
      if (!closed) finish("renew-failed");
    });
  }

  function connect() {
    if (segments >= 40) {
      finish("ceiling");
      return;
    }
    segments += 1;
    const token = ++generation;
    socket = openSocket(active.url, active.protocols);
    socket.onopen = () => {
      if (closed || token !== generation) return;
      socket.send(JSON.stringify({ type: "session-update", config: active.sessionConfig }));
      if (!capturing && capture) {
        capturing = true;
        capture(chunk => {
          if (!closed && socket) socket.send(JSON.stringify({ type: "input-audio-append", audio: chunk }));
        });
      }
    };
    socket.onmessage = event => {
      if (closed || token !== generation) return;
      let parsed;
      try {
        parsed = JSON.parse(typeof event.data === "string" ? event.data : "");
      } catch {
        return;
      }
      const events = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of events) {
        if (!item || typeof item !== "object") continue;
        if ((item.type === "audio-delta" || item.type === "response.audio.delta") && item.delta) {
          // Chunks of a response the owner has just talked over can still be in flight. Playing them
          // after the stop is the burst of stale speech that makes an interruption feel broken.
          if (now() >= discardAudioUntil) {
            assistantSpeaking = true;
            play?.(item.delta);
          }
        }
        if (item.type === "audio-transcript-delta" || item.type === "response.audio_transcript.delta") assistant += item.delta || "";
        if (item.type === "input-transcription-completed" && item.transcript) user = item.transcript;
        if (item.type === "conversation.item.input_audio_transcription.completed" && item.transcript) user = item.transcript;
        if (item.type === "response-done" || item.type === "response.done" || item.type === "output-audio-done") {
          assistantSpeaking = false;
          pumpRenew();
        }
        if (item.type === "speech-started") {
          assistantSpeaking = false;
          discardAudioUntil = now() + INTERRUPT_GUARD_MS;
          play?.stop?.();
        }
        const found = usageOf(item);
        if (found) usage = found;
        onEvent?.(item);
      }
    };
    socket.onclose = () => {
      if (closed || token !== generation) return;
      if (now() - segmentStarted < 3000) {
        quickCloses += 1;
        if (quickCloses >= 2) {
          finish("renew-failed");
          return;
        }
      } else {
        quickCloses = 0;
      }
      requestRenew();
    };
    arm();
  }

  function finish(reason) {
    if (closed) return summary(reason);
    closed = true;
    renewRequested = false;
    if (timer) cancel(timer);
    timer = null;
    generation += 1;
    try { socket?.close(); } catch { /* already closed */ }
    socket = null;
    play?.stop?.();
    const result = summary(reason);
    onStop?.(result);
    return result;
  }

  return {
    start() { connect(); },
    stop(reason = "stop") { return finish(reason); },
  };
}

export function player(context) {
  const sources = [];
  let next = 0;
  return {
    push(base64) {
      const binary = atob(base64);
      const pcm = new Int16Array(binary.length / 2);
      for (let index = 0; index < pcm.length; index += 1) {
        pcm[index] = binary.charCodeAt(index * 2) | (binary.charCodeAt(index * 2 + 1) << 8);
      }
      const buffer = context.createBuffer(1, pcm.length, 24000);
      const channel = buffer.getChannelData(0);
      for (let index = 0; index < pcm.length; index += 1) channel[index] = pcm[index] / 32768;
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(context.destination);
      const startAt = Math.max(context.currentTime + 0.05, next);
      // Drop a finished source so a long session does not keep every chunk it has ever played.
      source.onended = () => {
        const at = sources.indexOf(source);
        if (at >= 0) sources.splice(at, 1);
      };
      source.start(startAt);
      next = startAt + buffer.duration;
      sources.push(source);
    },
    stop() {
      for (const source of sources) {
        try { source.stop(); } catch { /* already ended */ }
      }
      sources.length = 0;
      next = 0;
    },
  };
}

export async function openBrowserRealtime(session, { onEvent, onStop, onSegment } = {}) {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  const context = new AudioCtx();
  const output = player(context);
  const play = chunk => output.push(chunk);
  play.stop = () => output.stop();
  let processor = null;
  let stream = null;
  const release = () => {
    processor?.disconnect();
    processor = null;
    stream?.getTracks().forEach(track => track.stop());
    stream = null;
    output.stop();
    context.close?.();
  };
  const client = createRealtimeClient({
    session,
    openSocket: (url, protocols) => new WebSocket(url, protocols),
    play,
    onSegment,
    onStop(summary) {
      release();
      onStop?.(summary);
    },
    capture(send) {
      const sink = context.createGain();
      sink.gain.value = 0;
      navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }).then(mic => {
        stream = mic;
        const input = context.createMediaStreamSource(mic);
        processor = context.createScriptProcessor(2048, 1, 1);
        processor.onaudioprocess = event => {
          const channel = event.inputBuffer.getChannelData(0);
          const pcm = downsampleToPcm16(channel, event.inputBuffer.sampleRate, 24000);
          if (pcm.length) send(pcm16Base64(pcm));
        };
        input.connect(processor);
        processor.connect(sink);
        sink.connect(context.destination);
      }).catch(error => onEvent?.({ type: "error", message: error?.message || "Microphone did not open." }));
    },
    onEvent(event) {
      if (event.type === "speech-started") output.stop();
      onEvent?.(event);
    },
  });
  client.start();
  return client;
}
