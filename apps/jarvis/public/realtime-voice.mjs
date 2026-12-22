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
  let socketOpen = false;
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
    socketOpen = false;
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
      socketOpen = true;
      if (!capturing && capture) {
        capturing = true;
        capture(chunk => {
          if (!closed && socketOpen && socket && (socket.readyState === undefined || socket.readyState === 1)) {
            socket.send(JSON.stringify({ type: "input-audio-append", audio: chunk }));
          }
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
          assistantSpeaking = true;
          play?.(item.delta);
        }
        if (item.type === "audio-transcript-delta" || item.type === "response.audio_transcript.delta") assistant += item.delta || "";
        if (item.type === "input-transcription-completed" && item.transcript) user = item.transcript;
        if (item.type === "conversation.item.input_audio_transcription.completed" && item.transcript) user = item.transcript;
        if (item.type === "response-done" || item.type === "response.done" || item.type === "output-audio-done") {
          assistantSpeaking = false;
          pumpRenew();
        }
        if (item.type === "speech-started" || item.type === "input_audio_buffer.speech_started") {
          assistantSpeaking = false;
          play?.stop?.();
        }
        const found = usageOf(item);
        if (found) usage = found;
        onEvent?.(item);
      }
    };
    socket.onclose = () => {
      if (closed || token !== generation) return;
      socketOpen = false;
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

function player(context) {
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
      source.start(startAt);
      next = startAt + buffer.duration;
      sources.push(source);
      source.onended = () => {
        const index = sources.indexOf(source);
        if (index !== -1) sources.splice(index, 1);
        source.disconnect();
      };
    },
    stop() {
      for (const source of sources.splice(0)) {
        try { source.stop(); } catch { /* already ended */ }
      }
      next = 0;
    },
  };
}

// Call synchronously from the Talk handler, before awaiting a token request.
export function prepareBrowserRealtime() {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx || !navigator.mediaDevices?.getUserMedia) throw new Error("This browser cannot open live audio.");
  const context = new AudioCtx();
  let stream = null;
  let closed = false;
  const dispose = () => {
    if (closed) return;
    closed = true;
    stream?.getTracks().forEach(track => track.stop());
    Promise.resolve(context.close?.()).catch(() => {});
  };
  const ready = (async () => {
    let timer;
    try {
      const unlocked = Promise.race([
        Promise.resolve(context.state === "suspended" ? context.resume() : undefined),
        new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("Audio did not unlock. Tap Talk again.")), 3000); }),
      ]).then(() => {
        if (context.state !== "running") throw new Error("Audio did not unlock. Tap Talk again.");
      });
      const mic = navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }).then(open => {
        if (closed) { open.getTracks().forEach(track => track.stop()); return; }
        stream = open;
      });
      await Promise.all([unlocked, mic]);
      if (closed || !stream) throw new Error("Listening stopped.");
      return { context, stream, dispose };
    } catch (error) {
      dispose();
      throw error;
    } finally { clearTimeout(timer); }
  })();
  return { ready, dispose };
}

export function openBrowserRealtime(session, { device, onEvent, onStop, onSegment } = {}) {
  const { context, stream, dispose } = device;
  const output = player(context);
  const play = chunk => output.push(chunk);
  play.stop = () => output.stop();
  let processor = null;
  let source = null;
  let sink = null;
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    processor?.disconnect();
    processor = null;
    source?.disconnect();
    sink?.disconnect();
    output.stop();
    dispose();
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
      if (released) return;
      try {
        sink = context.createGain();
        sink.gain.value = 0;
        source = context.createMediaStreamSource(stream);
        processor = context.createScriptProcessor(2048, 1, 1);
        processor.onaudioprocess = event => {
          if (released || context.state !== "running") return;
          const channel = event.inputBuffer.getChannelData(0);
          const pcm = downsampleToPcm16(channel, event.inputBuffer.sampleRate, 24000);
          if (pcm.length) send(pcm16Base64(pcm));
        };
        source.connect(processor);
        processor.connect(sink);
        sink.connect(context.destination);
      } catch (error) {
        onEvent?.({ type: "error", message: error?.message || "Microphone did not open." });
        client.stop("device-error");
      }
    },
    onEvent,
  });
  try { client.start(); } catch (error) { release(); throw error; }
  return client;
}
