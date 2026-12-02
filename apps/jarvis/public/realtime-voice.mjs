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

export function createRealtimeClient({ session, openSocket, now = () => Date.now(), play, capture, onEvent, onStop }) {
  let socket = null;
  let closed = false;
  let timer = null;
  let assistant = "";
  let user = "";
  let usage = null;
  const started = now();
  const summary = reason => ({
    reason,
    id: session?.id || "",
    durationMs: Math.max(0, now() - started),
    userText: user.trim().slice(0, 2000),
    assistantText: assistant.trim().slice(0, 4000),
    usage,
  });
  return {
    start() {
      socket = openSocket(session.url, session.protocols);
      socket.onopen = () => {
        socket.send(JSON.stringify({ type: "session-update", config: session.sessionConfig }));
        capture?.(chunk => {
          if (!closed) socket.send(JSON.stringify({ type: "input-audio-append", audio: chunk }));
        });
      };
      socket.onmessage = event => {
        let parsed;
        try {
          parsed = JSON.parse(typeof event.data === "string" ? event.data : "");
        } catch {
          return;
        }
        const events = Array.isArray(parsed) ? parsed : [parsed];
        for (const item of events) {
          if (!item || typeof item !== "object") continue;
          if (item.type === "audio-delta" && item.delta) play?.(item.delta);
          if (item.type === "audio-transcript-delta") assistant += item.delta || "";
          if (item.type === "input-transcription-completed" && item.transcript) user = item.transcript;
          if (item.type === "speech-started") play?.stop?.();
          const found = usageOf(item);
          if (found) usage = found;
          onEvent?.(item);
        }
      };
      timer = setTimeout(() => this.stop("cap"), Number(session.maxMs) || 45000);
    },
    stop(reason = "stop") {
      if (closed) return summary(reason);
      closed = true;
      clearTimeout(timer);
      try { socket?.close(); } catch { /* already closed */ }
      play?.stop?.();
      const result = summary(reason);
      onStop?.(result);
      return result;
    },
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

export async function openBrowserRealtime(session, { onEvent, onStop } = {}) {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  const context = new AudioCtx();
  const output = player(context);
  const play = chunk => output.push(chunk);
  play.stop = () => output.stop();
  let processor = null;
  let stream = null;
  const client = createRealtimeClient({
    session,
    openSocket: (url, protocols) => new WebSocket(url, protocols),
    play,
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
    onStop,
    onEvent(event) {
      if (event.type === "speech-started") output.stop();
      onEvent?.(event);
    },
  });
  const original = client.stop.bind(client);
  client.stop = reason => {
    processor?.disconnect();
    stream?.getTracks().forEach(track => track.stop());
    output.stop();
    context.close?.();
    return original(reason);
  };
  client.start();
  return client;
}
