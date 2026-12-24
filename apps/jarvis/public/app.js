import { bargeIn, commandFromSpeech, createTurnGate, deviceVoice, isEcho } from "./voice-commands.mjs";
import { openBrowserRealtime, prepareBrowserRealtime } from "./realtime-voice.mjs";
import { createHologram } from "./hologram.mjs";

const NAV = [
  { id: "Home", label: "Command Center", icon: "◎" },
  { id: "Marketing", label: "Marketing", icon: "▣" },
  { id: "Buxme", label: "Buxme", icon: "◆" },
  { id: "Agency", label: "Vexora Digital", icon: "◇" },
  { id: "DriveNest", label: "DriveNest Auto Care", icon: "⬡" },
  { id: "Trading", label: "Trading Intelligence", icon: "◈" },
  { id: "Agents", label: "Agents", icon: "⚙" },
  { id: "Tasks", label: "Tasks", icon: "☰" },
  { id: "Overview", label: "Analytics", icon: "▦" },
  { id: "Automations", label: "Automations", icon: "⟳" },
  { id: "Services", label: "Integrations", icon: "☍" },
  { id: "Approvals", label: "Approvals", icon: "✓" },
  { id: "History", label: "Activity History", icon: "▤" },
  { id: "Memory", label: "Memory", icon: "◌" },
  { id: "Testing", label: "Testing", icon: "⌁" },
  { id: "Settings", label: "Settings", icon: "◉" },
];

const state = {
  authenticated: false,
  buxme: false,
  section: "Home",
  phoneTab: "Command",
  desk: null,
  chatOpen: false,
  muted: false,
  messages: [],
  tasks: [],
  logs: [],
  businesses: [],
  services: null,
  status: null,
  gates: null,
  error: "",
  notice: "",
  voiceOn: false,
  handsFree: false,
  orb: "idle",
  setup: "",
  setupStep: 0,
  setupField: 0,
  lastAlertKey: "",
  micId: storedMic(),
  mics: [],
  lastSpoken: "",
  lastDraftId: null,
  focusDraft: null,
  micStream: null,
  voiceRate: storedNumber("jarvis-voice-rate", 1),
  voiceVolume: storedNumber("jarvis-voice-volume", 1),
  voiceDiag: { microphone: "Not started", recognition: "Unchecked", tts: "Unchecked", playback: "Idle", lastError: "", lastEngine: "", lastBytes: 0 },
  memoryRows: null,
  memoryQuery: "",
  memoryDraft: "",
  memoryEdit: "",
  clock: "",
  trading: null,
};
function storedMic() {
  try { return localStorage.getItem("jarvis-mic") || ""; } catch { return ""; }
}
function storedNumber(key, fallback) {
  try {
    const value = Number(localStorage.getItem(key));
    return Number.isFinite(value) ? value : fallback;
  } catch { return fallback; }
}
let recognition = null;
let cancelRecognitionTurn = null;
let listenSeq = 0;
let audio = null;
let speakSeq = 0;
let hologram = null;
let renderQueued = false;
let audioLevel = 0;
const base = new URL(".", import.meta.url).pathname.replace(/\/$/, "");
const root = document.querySelector("#root");

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (key === "class") node.className = value;
    else if (key.startsWith("on") && typeof value === "function") node.addEventListener(key.slice(2).toLowerCase(), value);
    else if (value === false || value == null) continue;
    else node.setAttribute(key, String(value));
  }
  const append = child => {
    if (child == null || child === false) return;
    if (Array.isArray(child)) { for (const item of child) append(item); return; }
    node.append(child.nodeType ? child : document.createTextNode(String(child)));
  };
  append(children);
  return node;
}
function formatTime(iso) {
  if (!iso) return "";
  return `${new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(iso))} ET`;
}
async function api(path, { method = "GET", body, timeoutMs = 12000 } = {}) {
  const controller = typeof AbortController === "function" ? new AbortController() : null;
  const timer = controller && timeoutMs ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: { "Content-Type": "application/json", "x-jarvis-client": "dashboard" },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller?.signal,
    });
    const type = response.headers.get("content-type") || "";
    const payload = type.includes("json") ? await response.json().catch(() => null) : null;
    if (!response.ok) throw new Error(payload?.error || "Request failed.");
    return payload;
  } catch (error) {
    if (error?.name === "AbortError") throw new Error("Jarvis timed out. Tap Retry.");
    throw error;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
function mapOrbState(next) {
  if (state.muted) return "offline";
  if (next === "muted") return "offline";
  if (next === "working") return "executing";
  if (next === "listening") return "listening";
  if (next === "thinking") return "thinking";
  if (next === "speaking") return "speaking";
  if (next === "researching") return "researching";
  if (next === "waiting") return "waiting";
  if (next === "warning") return "warning";
  if (next === "error") return "error";
  if (!opsStatus().on) return "offline";
  const running = (state.tasks || []).some(task => task.status === "running");
  const waiting = (state.desk?.waiting || []).length || (state.tasks || []).some(task => task.status === "proposed");
  if (running) return "executing";
  if (waiting) return "waiting";
  return "idle";
}
function setOrb(next) {
  state.orb = next;
  const mapped = mapOrbState(next);
  const orb = document.querySelector(".orb");
  if (orb) orb.dataset.state = next;
  const label = document.querySelector("#orb-label");
  if (label) label.textContent = mapped;
  hologram?.setState(mapped, audioLevel);
}
function scheduleRender() {
  if (renderQueued) return;
  renderQueued = true;
  queueMicrotask(() => {
    renderQueued = false;
    render();
  });
}
function pickBritishVoice() {
  const voices = window.speechSynthesis?.getVoices?.() || [];
  const ranked = [
    voices.find(v => /^en[-_]gb$/i.test(v.lang) && /\b(?:Microsoft )?George\b/i.test(v.name)),
    voices.find(v => /^en[-_]gb$/i.test(v.lang) && /\bDaniel\b/i.test(v.name)),
    voices.find(v => /en-GB/i.test(v.lang) && /male|daniel|george|oliver|thomas|arthur/i.test(v.name)),
    voices.find(v => /en-GB/i.test(v.lang) && !/female|woman|zira|samantha|karen|moira/i.test(v.name)),
    voices.find(v => /en-GB/i.test(v.lang)),
    voices.find(v => /british|uk english/i.test(v.name)),
  ].filter(Boolean);
  return ranked[0] || null;
}
function nowClock() {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date()) + " ET";
}
function speaker() {
  if (!audio) {
    audio = new Audio();
    audio.preload = "auto";
    audio.setAttribute("playsinline", "true");
  }
  return audio;
}
function unlockAudio() {
  const el = speaker();
  if (!el.src) el.src = `${base}/silence.wav`;
  el.volume = Math.max(0.05, Number(state.voiceVolume) || 1);
  const started = el.play();
  if (started?.then) {
    started.then(() => {
      el.pause();
      state.voiceDiag.playback = "Unlocked";
    }).catch(error => {
      state.voiceDiag.playback = "Blocked";
      state.voiceDiag.lastError = error?.message || "The browser blocked audio.";
    });
  }
  if (window.speechSynthesis) {
    const primer = new SpeechSynthesisUtterance(" ");
    primer.volume = 0;
    window.speechSynthesis.speak(primer);
  }
}
function stopMic() {
  state.micStream?.getTracks().forEach(track => track.stop());
  state.micStream = null;
}
function stopRecognition() {
  const active = recognition;
  recognition = null;
  cancelRecognitionTurn?.();
  cancelRecognitionTurn = null;
  try {
    if (typeof active?.abort === "function") active.abort();
    else active?.stop?.();
  } catch { /* a recognizer may already have ended */ }
}
function stopPlayback() {
  speakSeq += 1;
  audio?.pause();
  window.speechSynthesis?.cancel();
  realtimeClient?.player?.stop?.();
  if (!state.muted && state.orb === "speaking") setOrb("listening");
}
function interruptSpeech() {
  stopPlayback();
  listenSeq += 1;
  stopRecognition();
  stopMic();
  void closeRealtime("interrupt");
  setOrb(state.muted ? "muted" : "idle");
}
function muteNow() {
  state.muted = true;
  state.handsFree = false;
  interruptSpeech();
  setOrb("muted");
  render();
}
function voiceBrief(text) {
  const clean = String(text ?? "").replace(/\s+/g, " ").trim();
  if (clean.length <= 900) return clean;
  const cut = clean.slice(0, 900);
  const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("? "), cut.lastIndexOf("! "));
  return (end > 240 ? cut.slice(0, end + 1) : cut).trim();
}
async function speak(text) {
  const spoken = voiceBrief(text) || String(text ?? "");
  const sequence = ++speakSeq;
  state.lastSpoken = spoken;
  if (!state.handsFree) {
    stopMic();
    recognition?.abort?.();
    recognition?.stop();
  }
  audio?.pause();
  window.speechSynthesis?.cancel();
  setOrb("speaking");
  if (state.services?.speech?.neural) {
    try {
      state.voiceDiag.tts = "Requesting neural audio";
      const response = await fetch(`${base}/api/speech`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-jarvis-client": "dashboard" },
        body: JSON.stringify({ text: spoken, speed: state.voiceRate || 1 }),
      });
      const type = response.headers.get("content-type") || "";
      if (response.ok && type.includes("audio")) {
        const blob = await response.blob();
        const bytes = Number(response.headers.get("x-jarvis-audio-bytes") || blob.size || 0);
        if (blob.size < 64) throw new Error("Neural audio was empty.");
        const url = URL.createObjectURL(blob);
        const el = speaker();
        el.pause();
        el.src = url;
        el.volume = Math.max(0, Math.min(1, Number(state.voiceVolume) || 1));
        el.playbackRate = Math.max(0.75, Math.min(1.25, Number(state.voiceRate) || 1));
        state.voiceDiag.tts = "Neural audio received";
        state.voiceDiag.lastEngine = "neural";
        state.voiceDiag.lastBytes = bytes;
        state.voiceDiag.playback = "Playing";
        await new Promise((resolve, reject) => {
          el.onended = () => { URL.revokeObjectURL(url); state.voiceDiag.playback = "Finished"; resolve(); };
          el.onerror = () => { URL.revokeObjectURL(url); reject(new Error("playback")); };
          el.play().then(() => { state.voiceDiag.playback = "Playing"; }).catch(reject);
        });
        if (sequence !== speakSeq || state.muted) return;
        setOrb(state.handsFree ? "listening" : "idle");
        if (state.handsFree) setTimeout(() => { if (state.handsFree && !state.muted && speakSeq === sequence) startListening(); }, 400);
        return;
      }
      const failure = await response.json().catch(() => ({}));
      state.voiceDiag.lastError = failure.error || "Neural voice did not return audio.";
      state.voiceDiag.tts = "Neural unavailable";
      state.error = "Neural speech did not play. Device speech will be used.";
    } catch (error) {
      state.voiceDiag.playback = "Blocked";
      state.voiceDiag.lastError = error?.message || "Neural speech did not play.";
      state.error = "Neural speech did not play. Device speech will be used.";
      setOrb("warning");
    }
  }
  if (!window.speechSynthesis || typeof window.SpeechSynthesisUtterance !== "function") {
    state.error = "This browser cannot play speech. The reply is on screen.";
    setOrb("idle");
    render();
    return;
  }
  await new Promise(resolve => {
    let settled = false;
    const finish = () => { if (settled) return; settled = true; resolve(); };
    const timer = setTimeout(() => {
      if (state.voiceDiag.playback !== "Finished") {
        state.voiceDiag.playback = "Unconfirmed";
        state.voiceDiag.lastError = "Device speech did not report that it finished.";
      }
      finish();
    }, Math.min(20000, 1200 + spoken.length * 45));
    try {
      state.voiceDiag.tts = "Device speech";
      state.voiceDiag.lastEngine = "device";
      state.voiceDiag.playback = "Playing";
      const item = new SpeechSynthesisUtterance(spoken);
      item.rate = Math.max(0.7, Math.min(1.35, Number(state.voiceRate) || 1));
      item.volume = Math.max(0, Math.min(1, Number(state.voiceVolume) || 1));
      item.lang = "en-GB";
      const british = pickBritishVoice();
      if (british) item.voice = british;
      item.onend = () => { clearTimeout(timer); state.voiceDiag.playback = "Finished"; finish(); };
      item.onerror = () => {
        clearTimeout(timer);
        state.voiceDiag.playback = "Stopped";
        state.error = "Speech playback stopped. The reply is still on screen.";
        finish();
      };
      window.speechSynthesis.speak(item);
    } catch {
      clearTimeout(timer);
      state.voiceDiag.playback = "Stopped";
      state.error = "This browser could not play speech. The reply is still on screen.";
      finish();
    }
  });
  if (sequence !== speakSeq || state.muted) return;
  if (state.voiceDiag.playback !== "Finished") {
    setOrb("idle");
    return;
  }
  setOrb(state.handsFree ? "listening" : "idle");
  if (state.handsFree) setTimeout(() => { if (state.handsFree && !state.muted && speakSeq === sequence) startListening(); }, 400);
}
async function maybeOwnerAlert() {
  if (state.muted || !state.voiceOn || !bootReady) return;
  const waiting = (state.desk?.waiting || []).length;
  const blocked = (state.desk?.blocked || []).length;
  const calls = (state.desk?.calls || []).filter(call => call.status === "queued").length;
  let key = "";
  let line = "";
  if (waiting) {
    key = `waiting:${waiting}:${(state.desk?.waiting || [])[0]?.id || ""}`;
    line = waiting === 1 ? "Christian, one decision needs you on the desk." : `Christian, ${waiting} decisions need you on the desk.`;
  } else if (calls && state.integrations?.ready?.twilio) {
    key = `call:${calls}`;
    line = "Christian, one owner call is queued for your verified number.";
  } else if (blocked && !(state.status?.autonomy?.hostedSeen)) {
    key = "hosted-missing";
    line = "Hosted autonomy is waiting on the GitHub Actions CRON secret.";
  }
  if (!key || key === state.lastAlertKey || !line) return;
  state.lastAlertKey = key;
  await speak(line);
}
function rememberDraft(reply) {
  const waiting = state.desk?.waiting || [];
  const hit = waiting.find(item => String(reply || "").includes(item.title));
  state.lastDraftId = hit?.id || waiting[0]?.id || state.lastDraftId;
  state.lastPreviewId = hit?.previewId || waiting.find(item => item.id === state.lastDraftId)?.previewId || state.lastPreviewId;
}
function sectionFor(business) {
  if (business === "website-agency") return "Agency";
  if (business === "drivenest") return "DriveNest";
  if (business === "buxme") return "Buxme";
  return "Home";
}
function openDraft(id) {
  const waiting = state.desk?.waiting || [];
  const item = waiting.find(entry => entry.id === id) || waiting[0];
  if (!item) {
    state.error = "There is no draft to open.";
    render();
    return null;
  }
  state.error = "";
  state.focusDraft = item.id;
  state.lastDraftId = item.id;
  state.lastPreviewId = item.previewId || state.lastPreviewId;
  state.section = sectionFor(item.business);
  state.notice = `Opened ${item.title}.`;
  return item;
}
function openPreview(id) {
  const waiting = state.desk?.waiting || [];
  const item = waiting.find(entry => entry.previewId === id) || waiting.find(entry => entry.id === state.lastDraftId) || waiting.find(entry => entry.previewId);
  const previewId = item?.previewId || id;
  if (!previewId) {
    state.error = "There is no preview to open. Click the globe and ask who replied.";
    render();
    return null;
  }
  state.error = "";
  state.focusPreview = previewId;
  state.lastPreviewId = previewId;
  state.section = "Preview";
  state.notice = `Opened the preview for ${item?.title || "this reply"}.`;
  return item || { title: "the preview", previewId };
}
function openActivity(message) {
  const waiting = state.desk?.waiting || [];
  const hit = waiting.find(item => message.includes(item.title) || message.includes(item.title.replace(/^Reply to /, "")));
  if (hit) return openDraft(hit.id);
  state.notice = "That note has no saved item to open.";
  return null;
}
async function handleTranscript(text) {
  if (state.muted || isEcho(text, state.lastSpoken)) return;
  const command = commandFromSpeech(text);
  if (command.type === "ignore") return;
  interruptSpeech();
  if (command.type === "open-draft") {
    const item = openDraft(state.lastDraftId);
    render();
    if (item) await speak(`Opening ${item.title}.`);
    return;
  }
  if (command.type === "open-preview") {
    const item = openPreview(state.lastPreviewId);
    render();
    if (item) await speak(`Opening the preview for ${item.title}.`);
    return;
  }
  setOrb("thinking");
  state.error = "";
  try {
    const data = await api("/api/voice/turn", { method: "POST", body: { transcript: command.text } });
    state.messages = data.messages;
    state.voiceOn = true;
    rememberDraft(data.reply);
    render();
    await speak(data.reply);
  } catch (error) {
    state.error = `${error.message} The last answer stays on screen. Click the globe to try again.`;
    setOrb("idle");
    render();
  }
}
async function loadMics(stream) {
  if (!navigator.mediaDevices?.enumerateDevices) return;
  const devices = await navigator.mediaDevices.enumerateDevices();
  state.mics = devices.filter(device => device.kind === "audioinput").map((device, index) => ({ id: device.deviceId, label: device.label || `Microphone ${index + 1}` }));
  if (stream && !state.micId) state.micId = stream.getAudioTracks()[0]?.getSettings?.().deviceId || "";
}
function talkHint() {
  return phoneMode() ? "tap Talk" : "click the globe";
}
let realtimeClient = null;
let pendingRealtime = null;
let realtimeDeclined = false;
function closeRealtime(reason) {
  pendingRealtime?.dispose();
  pendingRealtime = null;
  const client = realtimeClient;
  realtimeClient = null;
  client?.stop(reason);
}
async function startRealtimeConversation(device, current = () => true) {
  let prior = { userText: "", assistantText: "" };
  const session = await api("/api/voice/realtime", { method: "POST", body: { context: prior }, timeoutMs: 20000 });
  if (!current()) {
    if (session.id) void api("/api/voice/realtime/settle", {method:"POST",body:{id:session.id,reason:"interrupt",durationMs:0},timeoutMs:15000}).catch(() => {});
    return false;
  }
  if (session.sessionConfig?.turnDetection?.type !== "semantic-vad") {
    if (session.id) void api("/api/voice/realtime/settle", {method:"POST",body:{id:session.id,reason:"invalid-config",durationMs:0},timeoutMs:15000}).catch(() => {});
    throw new Error("Live voice did not enable semantic turn detection.");
  }
  let assistant = "";
  let client;
  try { client = openBrowserRealtime(session, {
    device,
    async onSegment(summary) {
      prior = {
        userText: `${prior.userText} ${summary.userText || ""}`.trim().slice(-900),
        assistantText: `${prior.assistantText} ${summary.assistantText || ""}`.trim().slice(-900),
      };
      await api("/api/voice/realtime/settle", { method: "POST", body: summary, timeoutMs: 15000 });
      if (state.muted) return null;
      try {
        const next = await api("/api/voice/realtime", { method: "POST", body: { context: prior }, timeoutMs: 20000 });
        if (next.sessionConfig?.turnDetection?.type !== "semantic-vad") return null;
        return next;
      } catch (error) {
        state.handsFree = false;
        state.notice = error?.message || "Live voice paused at the daily AI ceiling.";
        setOrb("idle");
        render();
        return null;
      }
    },
    onStop(summary) {
      realtimeClient = null;
      if (summary.reason !== "renew") {
        api("/api/voice/realtime/settle", { method: "POST", body: summary, timeoutMs: 15000 }).catch(() => {});
      }
      if (["ceiling", "renew-failed", "device-error"].includes(summary.reason)) {
        state.handsFree = false;
        state.notice = summary.reason === "device-error" ? "Live microphone stopped. Tap Talk to retry or type instead." : state.notice || "Live voice stopped. Typed chat still works.";
        setOrb("idle");
      }
      render();
    },
    onEvent(event) {
      if (state.muted) return;
      if (event.type === "speech-started" || event.type === "input_audio_buffer.speech_started") {
        if (state.orb === "speaking") assistant = "";
        setOrb("listening");
      }
      if (event.type === "audio-delta" || event.type === "response.audio.delta") setOrb("speaking");
      if (event.type === "audio-transcript-delta" || event.type === "response.audio_transcript.delta") assistant += event.delta || "";
      if ((event.type === "input-transcription-completed" || event.type === "conversation.item.input_audio_transcription.completed") && event.transcript) {
        state.messages = [...(state.messages || []), { id: `live-user-${Date.now()}`, role: "user", content: event.transcript, source: "realtime" }];
        render();
      }
      if ((event.type === "response-done" || event.type === "response.done") && assistant.trim()) {
        state.messages = [...(state.messages || []), { id: `live-assistant-${Date.now()}`, role: "assistant", content: assistant.trim(), source: "realtime", model: session.model }];
        state.lastSpoken = assistant.trim();
        assistant = "";
        render();
      }
      if (event.type === "error") {
        state.voiceDiag.lastError = event.message || "Live voice stopped.";
        realtimeDeclined = true;
      }
    },
  }); } catch (error) {
    if (session.id) void api("/api/voice/realtime/settle", {method:"POST",body:{id:session.id,reason:"device-error",durationMs:0},timeoutMs:15000}).catch(() => {});
    throw error;
  }
  if (!current()) { client.stop("interrupt"); return false; }
  realtimeClient = client;
  state.voiceDiag.lastEngine = "realtime";
  state.voiceDiag.recognition = "Semantic turn detection";
  setOrb("listening");
  return true;
}
async function startListening(options = {}) {
  if (options.fresh) realtimeDeclined = false;
  if (state.muted) { stopMic(); setOrb("muted"); return; }
  if (realtimeClient || pendingRealtime) return;
  const attempt = ++listenSeq;
  const currentAttempt = () => attempt === listenSeq && !state.muted;
  if (state.services?.speech?.realtime && !realtimeDeclined) {
    try {
      // Do not consume the browser's Talk gesture on a network round trip.
      const pending = pendingRealtime = prepareBrowserRealtime();
      try {
        const device = await pending.ready;
        if (!currentAttempt()) { pending.dispose(); return; }
        if (!await startRealtimeConversation(device, currentAttempt)) pending.dispose();
        return;
      } catch (error) {
        pending.dispose();
        throw error;
      } finally {
        if (pendingRealtime === pending) pendingRealtime = null;
      }
    } catch (error) {
      if (!currentAttempt()) return;
      realtimeDeclined = true;
      state.voiceDiag.lastError = error?.message || "Live voice did not open.";
      if (error?.name === "NotAllowedError" || error?.name === "SecurityError") {
        state.error = "Microphone permission was blocked. Allow it for this site or type instead.";
        state.handsFree = false;
        setOrb("idle");
        render();
        return;
      }
      state.error = "Live voice did not open. Device listening will be used.";
    }
  }
  if (!currentAttempt()) return;
  const Ctor = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Ctor) {
    state.error = `This browser has no speech recognition. Use the latest Chrome or Edge, allow the microphone, then ${talkHint()}.`;
    setOrb("idle");
    render();
    return;
  }
  if (navigator.mediaDevices?.getUserMedia) {
    try {
      stopMic();
      const audioConstraints = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
      if (state.micId) audioConstraints.deviceId = { exact: state.micId };
      const acquired = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });
      if (!currentAttempt()) { acquired.getTracks().forEach(track => track.stop()); return; }
      state.micStream = acquired;
      state.voiceDiag.microphone = "Open";
      await loadMics(state.micStream);
    } catch (error) {
      if (!currentAttempt()) return;
      stopMic();
      if (error?.name === "NotAllowedError" || error?.name === "SecurityError") {
        state.error = `Microphone permission was blocked. Allow it for this site, then ${talkHint()}.`;
        setOrb("idle");
        render();
        return;
      }
      state.error = phoneMode()
        ? "The microphone did not open. Allow microphone access for Jarvis, then tap Talk."
        : "The selected microphone did not open. Choose another microphone, then click the globe.";
      setOrb("idle");
      render();
      return;
    }
  }
  if (!currentAttempt()) return;
  stopRecognition();
  const active = recognition = new Ctor();
  state.voiceDiag.recognition = "Starting";
  active.lang = "en-US";
  active.interimResults = true;
  active.continuous = true;
  const current = () => currentAttempt() && recognition === active;
  const gate = createTurnGate(line => {
    if (current() && state.orb !== "speaking" && !isEcho(line,state.lastSpoken)) void handleTranscript(line);
  }, { finalOnly: true });
  cancelRecognitionTurn = gate.cancel;
  let pendingFinal = false;
  active.onresult = event => {
    if (!current()) return;
    const results = Array.from(event.results);
    const latest = results.map(result => result[0]?.transcript || "").join(" ").trim();
    if (!latest || isEcho(latest,state.lastSpoken)) return;
    const final = results.length > 0 && results.every(result => result.isFinal);
    if (state.orb === "speaking") {
      // Never interrupt playback on a provisional recognizer fragment or self-echo.
      if (!final || !bargeIn(latest,state.lastSpoken)) return;
      stopPlayback();
    }
    pendingFinal = final;
    gate.hear(latest,final);
  };
  active.onerror = event => {
    if (!current()) return;
    const code = event.error;
    if (code === "aborted" || state.muted) return;
    stopRecognition();
    stopMic();
    if (state.orb === "speaking") return;
    state.error = code === "not-allowed"
      ? `Microphone permission was blocked. Allow it for this site, then ${talkHint()}.`
      : code === "no-speech"
        ? ""
        : `Listening failed. ${phoneMode() ? "Tap Talk" : "Click the globe"} to try again.`;
    if (code === "no-speech" && state.handsFree && !state.muted) {
      setTimeout(() => { if (state.handsFree && currentAttempt()) startListening(); }, 300);
      return;
    }
    setOrb("idle");
    render();
  };
  active.onend = () => {
    if (!current()) return;
    stopMic();
    if (state.orb !== "listening") return;
    if (!state.handsFree) { setOrb("idle"); return; }
    const sequence = speakSeq;
    // Allow the final transcript timer to deliver before replacing this session.
    setTimeout(() => {
      if (current() && state.handsFree && sequence === speakSeq &&
          state.orb === "listening" && !realtimeClient && !pendingRealtime) startListening();
    }, pendingFinal ? 2350 : 550);
  };
  try {
    active.start();
    state.voiceDiag.recognition = "Listening";
    setOrb("listening");
  } catch (error) {
    stopRecognition();
    stopMic();
    state.error = `The microphone did not start. ${phoneMode() ? "Tap Talk" : "Click the globe"} once more.`;
    setOrb("idle");
    render();
  }
}
let lastTickAt = 0;
let bootReady = false;
let tickInFlight = false;
async function maybeTick(force = false) {
  if (!state.authenticated || !bootReady || tickInFlight) return null;
  if (!force && Date.now() - lastTickAt < 14 * 60 * 1000) return null;
  tickInFlight = true;
  lastTickAt = Date.now();
  const previous = state.orb;
  setOrb("working");
  try {
    const result = await api("/api/work/tick", { method: "POST", body: { force: Boolean(force) }, timeoutMs: 60000 });
    if (!result.skipped) {
      const done = result.worker?.completed?.length || 0;
      const drafts = result.worker?.drafts?.length || 0;
      const researched = result.research?.examined;
      const prospects = result.research?.prospects;
      const parts = [];
      if (done) parts.push(`completed ${done} task${done === 1 ? "" : "s"}`);
      if (drafts) parts.push(`saved ${drafts} unsent draft${drafts === 1 ? "" : "s"}`);
      if (researched != null) parts.push(`research examined ${researched}`);
      if (prospects) parts.push(`${prospects} prospect${prospects === 1 ? "" : "s"} recorded`);
      if (result.metrics?.buxme?.connected) parts.push("Buxme metrics refreshed");
      if (result.metrics?.drivenest?.connected) parts.push("DriveNest metrics refreshed");
      if (result.trading && !result.trading.error) parts.push("paper trading tick");
      state.notice = parts.length
        ? `Work now: ${parts.join("; ")}. Drafts and research are not sales.`
        : (result.note || "Autonomy tick ran. No task finished this pass.");
      setOrb("executing");
      await refresh({ allowTick: false });
      if (state.authenticated) render();
    } else {
      state.notice = result.note || "Tick skipped.";
      if (state.authenticated) render();
    }
    return result;
  } catch (error) {
    state.error = error.message;
    if (state.authenticated) render();
    return null;
  } finally {
    tickInFlight = false;
    if (state.orb === "working") setOrb(previous === "working" ? "idle" : previous);
  }
}
async function refresh({ allowTick = true } = {}) {
  await refreshSafe();
  if (allowTick) maybeTick(false);
  maybeOwnerAlert().catch(() => undefined);
}
function deskWait() {
  const operator = state.desk?.operator;
  if (!operator) return "The hosted check has not run on this server yet.";
  return operator.lastRunAt ? `${operator.decision} Last check ${formatTime(operator.lastRunAt)}.` : operator.decision;
}
function connectionText() {
  const ai = state.services?.aiGateway;
  const link = state.status?.connection;
  const ceiling = state.services?.spendCeiling?.note || "AI spend stops at $3 per day and $30 per month. Target $1 per day. Monthly alerts at $15, $25, and $28.";
  const persist = state.services?.persistence?.note || "";
  const statusText = link?.connected || ai?.connected
    ? `AI connected via ${link?.auth || ai?.auth || "gateway"}. ${ai?.spendNote || "The model router can answer."}`
    : (link?.reason || ai?.spendNote || "AI engine is disabled until a gateway credential and daily cap are present.");
  return `${statusText} ${ceiling} ${persist}`.trim();
}
function spendAlertText() {
  const ceiling = state.services?.spendCeiling;
  const usage = state.status?.usage || {};
  const spent = Number(usage.spendCents);
  const monthSpent = Number(usage.monthSpendCents ?? spent);
  if (!ceiling?.ok) return "";
  const dollars = (cents) => (cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2));
  const dailyCap = Number(ceiling.cents) || 300;
  const monthCap = Number(ceiling.monthlyCents) || 3000;
  if (Number.isFinite(monthSpent) && monthSpent + 25 > monthCap) return `AI spend is at the $${dollars(monthCap)} monthly hard cutoff. Model calls are paused until next month.`;
  if (Number.isFinite(spent) && spent + 25 > dailyCap) return `AI spend is at the $${dollars(dailyCap)} daily hard cutoff. Model calls are paused until tomorrow.`;
  const level = [...(ceiling.alerts || [1500, 2500, 2800])].reverse().find(item => monthSpent >= item);
  if (!level) return "";
  return `AI spend reached $${dollars(level)} of the $${dollars(monthCap)} monthly ceiling.`;
}
function routeText() {
  const routes = state.services?.aiGateway?.routes || {};
  const parts = ["conversation", "reasoning", "coding", "research", "background"].map(kind => routes[kind]?.[0] ? `${kind}: ${routes[kind][0]}` : "").filter(Boolean);
  return parts.length ? parts.join(" · ") : "Model routes are unavailable.";
}
function queueText() {
  const counts = state.status?.counts || {};
  return `Approval required ${counts.proposed ?? 0} · Queued ${counts.approved ?? 0} · Running ${counts.running ?? 0} · Completed ${counts.completed ?? 0} · Failed ${counts.failed ?? 0} · Blocked ${counts.blocked ?? 0}`;
}
function serviceLabel(name, service) {
  if (name === "aiGateway") {
    if (service.connected) return `Connected · ${service.auth || "gateway"}`;
    if (service.configured) return "Credential present, spending cap off";
    return "Not connected";
  }
  if (name === "speech") return service.neural ? "Neural speech on" : "Device speech";
  if (name === "persistence") {
    if (service.mode === "supabase") return "BudgetOS database";
    if (service.mode === "redis") return "Redis";
    return "Local disk (not durable)";
  }
  if (service.configured === true || service.localCommit === true) return "Configured";
  return "Not configured";
}
function opsStatus() {
  const link = state.desk?.connection || state.status?.connection || state.services?.aiGateway;
  const ai = link?.connected === true;
  const persist = state.desk?.persistence || state.services?.persistence?.mode;
  if (!state.desk && !state.services) return { on: false, text: "Starting" };
  if (!ai) {
    const reason = link?.reason || state.services?.aiGateway?.spendNote || "AI Gateway not connected";
    return { on: false, text: reason.length > 72 ? "AI engine off · see Settings" : `AI off · ${reason}` };
  }
  if (persist === "supabase" || persist === "redis") return { on: true, text: "AI online · durable memory" };
  return { on: true, text: "AI online · local memory" };
}
function field(label, control) { return el("label", {}, [label, control]); }
function button(label, onClick, className) { return el("button", { type: "button", class: className, onclick: onClick }, [label]); }
function appPath(value) {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//") || /[\s\\]/.test(value)) return "";
  let url;
  try { url = new URL(value, location.origin); } catch { return ""; }
  if (url.origin !== location.origin) return "";
  if (url.pathname === "/jarvis" || url.pathname.startsWith("/jarvis/")) return "";
  return `${url.pathname}${url.search}${url.hash}`;
}
function rememberReturn() {
  const requested = appPath(new URLSearchParams(location.search).get("return") || "");
  try {
    if (requested) sessionStorage.setItem("jarvis-return", requested);
    else if (!sessionStorage.getItem("jarvis-return")) {
      let fromRef = "";
      try {
        const ref = new URL(document.referrer);
        if (ref.origin === location.origin) fromRef = appPath(`${ref.pathname}${ref.search}${ref.hash}`);
      } catch { /* opened directly */ }
      sessionStorage.setItem("jarvis-return", fromRef || "/dashboard");
    }
  } catch { /* private mode still leaves through /dashboard */ }
}
function returnPath() {
  const requested = appPath(new URLSearchParams(location.search).get("return") || "");
  if (requested) return requested;
  try {
    const saved = appPath(sessionStorage.getItem("jarvis-return") || "");
    if (saved) return saved;
  } catch { /* fall through */ }
  return "/dashboard";
}
function leaveJarvis() {
  interruptSpeech();
  location.assign(returnPath());
}
function exitButton() {
  return el("button", {
    type: "button",
    class: "exit",
    "aria-label": "Close Jarvis and return to Buxme",
    onclick: () => leaveJarvis(),
  }, ["Close"]);
}
function fitScreen() {
  const height = window.visualViewport?.height || window.innerHeight;
  document.documentElement.style.setProperty("--jarvis-height", `${Math.round(height)}px`);
}
rememberReturn();
fitScreen();
let phoneLayout = phoneMode();
window.addEventListener("resize", () => {
  fitScreen();
  const next = phoneMode();
  if (next !== phoneLayout && state.authenticated) { phoneLayout = next; render(); }
  else phoneLayout = next;
});
window.visualViewport?.addEventListener("resize", fitScreen);

function renderLogin() {
  if (state.buxme) {
    root.replaceChildren(el("main", { class: "login" }, [el("section", { class: "card" }, [
      el("div", { class: "row" }, [exitButton()]),
      el("p", { class: "kicker" }, ["Jarvis"]),
      el("h1", {}, ["Command"]),
      el("p", { class: "muted" }, ["Sign in to Buxme with the admin account. Jarvis opens from that session. Shopify, Twilio, and CRON secrets are not required to open this screen."]),
      state.error ? el("p", { class: "error", role: "alert" }, [state.error]) : null,
      el("div", { class: "row" }, [
        el("a", { class: "primary", href: "/login?redirect=/jarvis" }, ["Sign in to Buxme"]),
        button("Retry", () => { state.error = ""; boot(); }),
      ]),
    ])]));
    return;
  }
  const password = el("input", { type: "password", autocomplete: "current-password", "aria-label": "Password" });
  const form = el("form", { class: "card", onsubmit: async event => {
    event.preventDefault();
    state.error = "";
    try {
      await api("/api/session", { method: "POST", body: { password: password.value } });
      state.authenticated = true;
      await refresh();
      render();
    } catch (error) { state.error = error.message; render(); }
  } }, [
    el("div", { class: "row" }, [exitButton()]),
    el("p", { class: "kicker" }, ["Jarvis"]),
    el("h1", {}, ["Command"]),
    el("p", { class: "muted" }, ["This is Jarvis, separate from Buxme. Sign in with the owner password configured on this server."]),
    field("Password", password),
    state.error ? el("p", { class: "error", role: "alert" }, [state.error]) : null,
    el("button", { class: "primary", type: "submit" }, ["Sign in"]),
  ]);
  root.replaceChildren(el("main", { class: "login" }, [form]));
}

const STATUS_LABEL = {
  proposed: "approval required",
  approved: "queued",
  running: "running",
  completed: "completed",
  failed: "failed",
  blocked: "blocked",
  rejected: "rejected",
};
function bubble(message) {
  const meta = message.role !== "assistant" ? ""
    : message.source === "gateway" ? `${message.kind || "request"} · ${message.model}`
      : message.source === "queue" ? "Task queue · no model call"
        : "";
  const failure = message.role === "assistant" && message.source === "unavailable" ? (message.error || "AI is not connected.") : "";
  return el("div", { class: `bubble ${message.role}` }, [
    el("strong", {}, [message.role === "user" ? "You" : "Jarvis"]),
    meta ? el("p", { class: "meta" }, [meta]) : null,
    failure && failure !== message.content ? el("p", { class: "error" }, [failure]) : null,
    el("p", {}, [message.content]),
  ]);
}
function taskCard(task) {
  const model = task.result?.source === "gateway"
    ? `answered by ${task.model?.model}`
    : task.status === "running" ? `running on ${task.model?.model || "the selected model"}`
      : task.model?.model ? `selected ${task.model.model}` : "model pending";
  return el("article", { class: "item" }, [
    el("strong", {}, [task.title]),
    el("p", { class: "muted" }, [`${task.businessName} · ${STATUS_LABEL[task.status] || task.status} · ${task.risk} risk · ${task.kind} · ${model}`]),
    task.result?.connectionError ? el("p", { class: "meta" }, [task.result.connectionError]) : null,
    task.lastError ? el("p", { class: "error" }, [task.lastError]) : null,
    task.result?.text ? el("p", {}, [task.result.text]) : null,
    task.result?.summary ? el("p", {}, [task.result.summary]) : null,
    ...(task.progress || []).slice(-4).map(entry => el("p", { class: "muted" }, [`${formatTime(entry.at)} · ${entry.message}`])),
    el("div", { class: "row" }, [
      task.status === "proposed" ? button("Approve", () => act(`/api/tasks/${task.id}/review`, { decision: "approved" })) : null,
      task.status === "proposed" ? button("Reject", () => act(`/api/tasks/${task.id}/review`, { decision: "rejected" }), "warn") : null,
      task.status === "failed" || task.status === "blocked" ? button("Retry as proposal", () => act(`/api/tasks/${task.id}/retry`, {})) : null,
    ]),
  ]);
}
async function act(path, body) {
  state.error = "";
  try { await api(path, { method: "POST", body }); await refresh(); state.notice = "Saved. No external account was changed."; }
  catch (error) { state.error = error.message; }
  render();
}
function pipelineText(pipe) {
  if (!pipe) return "No search has been saved. An uncontacted prospect is not revenue.";
  const revenue = Number.isInteger(pipe.revenueCents) && pipe.revenueCents > 0 ? `$${(pipe.revenueCents / 100).toFixed(2)}` : "none recorded";
  return `Discovered ${pipe.discovered ?? 0}. Contacted ${pipe.contacted ?? 0}. Replies ${pipe.replies ?? 0}. Quotes ${pipe.quotes ?? 0}. Deposits ${pipe.deposits ?? 0}. Completed sales ${pipe.completed ?? 0}. Recorded revenue: ${revenue}. An uncontacted prospect is not revenue.`;
}
function osmLink(url) {
  if (!/^https:\/\/www\.openstreetmap\.org\/(node|way)\/\d+$/.test(url || "")) return null;
  return el("a", { href: url, target: "_blank", rel: "noreferrer" }, ["OpenStreetMap"]);
}
function renderDaily() {
  const report = state.desk?.report;
  if (!report) return el("article", { class: "panel" }, [el("h2", {}, ["Daily report"]), el("p", { class: "muted" }, ["No daily report yet. A hosted check is recorded only after it runs."])]);
  return el("article", { class: "panel" }, [
    el("h2", {}, ["Daily report"]),
    el("h3", {}, ["Accomplished"]),
    ...(report.accomplished || []).map(line => el("p", {}, [line])),
    el("h3", {}, ["Blocked"]),
    ...(report.blocked || []).map(line => el("p", {}, [line])),
    el("h3", {}, ["Needs your approval"]),
    ...(report.needsApproval || []).length ? (report.needsApproval || []).map(line => el("p", {}, [line])) : [el("p", { class: "muted" }, ["Nothing is waiting on you."])],
  ]);
}
function metricCard(label, value) {
  const unavailable = value == null || value === "" || value === "unavailable";
  return el("div", { class: "metric" }, [
    el("span", {}, [label]),
    el("strong", { class: unavailable ? "metric-unavailable" : null }, [unavailable ? "Unavailable" : String(value)]),
  ]);
}
function liveMetric(key) {
  const sources = state.desk?.sources || {};
  const buxme = sources.buxme || {};
  const drivenest = sources.drivenest || {};
  const research = sources.research || {};
  const outreach = sources.outreach || {};
  const pipe = state.desk?.report?.pipeline;
  const counts = state.status?.counts || {};
  const usage = state.status?.usage || {};
  if (key === "buxmeUsers") {
    if (buxme.connected && Number.isInteger(buxme.subscriptions)) return buxme.subscriptions;
    return buxme.connected ? "connected" : "unavailable";
  }
  if (key === "mrr") return "unavailable";
  if (key === "prospects") {
    if (Number.isInteger(research.discovered)) return research.discovered;
    if (Number.isInteger(pipe?.discovered)) return pipe.discovered;
    if (Number.isInteger(counts.leads)) return counts.leads;
    return "unavailable";
  }
  if (key === "emails") {
    if (outreach.ready === true) return pipe?.contacted ?? "ready";
    return pipe?.contacted ?? "unavailable";
  }
  if (key === "replies") return pipe?.replies ?? (state.desk?.waiting || []).length ?? "unavailable";
  if (key === "approvals") return counts.proposed ?? (state.desk?.waiting || []).length ?? 0;
  if (key === "tasksActive") return (counts.running ?? 0) + (counts.approved ?? 0);
  if (key === "aiSpend") {
    if (usage.spendCents != null) return `$${(Number(usage.spendCents) / 100).toFixed(2)}`;
    return usage.requests != null ? `${usage.requests} req` : "unavailable";
  }
  if (key === "orders") return Number.isInteger(drivenest.openOrders) ? drivenest.openOrders : "unavailable";
  return "unavailable";
}
function agentRows() {
  const labels = [
    ["Marketing", t => /market|video|campaign|buxme/i.test(`${t.title} ${t.business}`)],
    ["Customer acquisition", t => /lead|prospect|outreach|customer|agency|vexora/i.test(`${t.title} ${t.business}`)],
    ["Website development", t => /website|demo|preview|site/i.test(`${t.title} ${t.detail || ""}`)],
    ["Business operations", t => /ops|operation|inbox|approval/i.test(`${t.title} ${t.kind || ""}`)],
    ["Product research", t => /product|supplier|drivenest|diagnostic/i.test(`${t.title} ${t.business}`)],
    ["Financial analytics", t => /revenue|mrr|stripe|finance/i.test(`${t.title}`)],
    ["System monitoring", t => /health|monitor|integrat|system/i.test(`${t.title}`)],
    ["Task scheduling", t => /schedul|tick|autonomy|plan/i.test(`${t.title}`)],
    ["Paper trading", t => /trad(e|ing)|paper|btc|eth|sol/i.test(`${t.title} ${t.detail || ""}`)],
  ];
  const tasks = state.tasks || [];
  const research = state.desk?.sources?.research;
  const autonomy = state.status?.autonomy || state.desk?.autonomy;
  return labels.map(([name, match]) => {
    const hit = tasks.find(match);
    let status = "Idle";
    if (hit?.status === "running") status = "Running";
    else if (hit?.status === "approved") status = "Queued";
    else if (hit?.status === "proposed") status = "Awaiting approval";
    else if (hit?.status === "blocked") status = "Blocked";
    else if (hit?.status === "failed") status = "Failed";
    else if (hit?.status === "completed") status = "Completed";
    else if (name === "Customer acquisition" && research) status = research.vexora === true ? "Usable evidence" : "No usable evidence";
    else if (name === "Marketing" && state.desk?.sources?.buxme) status = "No video posted";
    else if (name === "Product research" && state.desk?.sources?.drivenest) status = state.desk.sources.drivenest.successful ? "Sourcing evidence" : "Evidence missing";
    else if (name === "Task scheduling" && autonomy?.hostedWorker?.at) status = "Last run recorded";
    else if (name === "Task scheduling" && autonomy?.nextTickAt) status = "Planned";
    else if (name === "Paper trading" && state.trading?.paperOnly !== false) status = state.trading?.emergencyStop ? "Paused" : "Paper only";
    return { name, status, task: hit?.title || (name === "Customer acquisition" && research?.note) || "No assigned task" };
  });
}
function modelRouterPanel() {
  const routes = state.services?.aiGateway?.routes || {};
  const link = state.desk?.connection || state.status?.connection || state.services?.aiGateway || {};
  const connected = link.connected === true;
  const usage = state.status?.usage || {};
  const kinds = [
    ["Conversation", "conversation"],
    ["Reasoning", "reasoning"],
    ["Coding", "coding"],
    ["Research", "research"],
    ["Background", "background"],
  ];
  return el("aside", { class: "router panel" }, [
    el("p", { class: "kicker" }, ["AI Model Router"]),
    el("p", { class: connected ? "ok" : "danger" }, [connected ? `Provider linked · ${link.auth || state.services?.aiGateway?.auth || "gateway"}` : "Provider offline"]),
    !connected ? el("p", { class: "muted" }, [link.reason || state.services?.aiGateway?.spendNote || "Waiting for AI Gateway OIDC or API key."]) : null,
    el("div", { class: "list-rows" }, kinds.map(([label, key]) => {
      const model = routes[key]?.[0];
      return el("article", {}, [
        el("strong", {}, [label]),
        el("p", { class: "muted" }, [model || "Route unset"]),
      ]);
    })),
    el("p", { class: "muted" }, [`Usage today $${((Number(usage.spendCents) || 0) / 100).toFixed(2)} of $${((state.services?.spendCeiling?.cents || 300) / 100).toFixed(0)} · month $${((Number(usage.monthSpendCents) || 0) / 100).toFixed(2)} of $${((state.services?.spendCeiling?.monthlyCents || 3000) / 100).toFixed(0)} · target $1/day`]),
    spendAlertText() ? el("p", { class: "danger" }, [spendAlertText()]) : null,
    el("p", { class: "muted" }, [`Speech: ${state.services?.speech?.neural ? "neural British (fable)" : "device British fallback"}`]),
    state.status?.lastError ? el("p", { class: "error" }, [`${state.status.lastError.model || "model"}: ${state.status.lastError.message}`]) : null,
  ]);
}
function agentsPanel() {
  return el("aside", { class: "agents-panel panel" }, [
    el("p", { class: "kicker" }, ["Agent System"]),
    el("div", { class: "list-rows" }, agentRows().map(row => el("article", { class: "agent-state" }, [
      el("span", {}, [row.name]),
      el("em", {}, [row.status]),
    ]))),
  ]);
}
function bindHologram(canvas) {
  if (!canvas) return;
  hologram?.stop?.();
  hologram = createHologram(canvas);
  hologram.setState(mapOrbState(state.orb), audioLevel);
  hologram.start();
}
function renderHome() {
  const desk = state.desk;
  const waiting = desk?.waiting || [];
  const recent = (state.logs || []).slice(-6).reverse();
  const next = desk?.choice || "No next action recorded.";
  return el("section", { class: "command-grid" }, [
    el("aside", { class: "metrics panel" }, [
      el("p", { class: "kicker" }, ["Performance"]),
      metricCard("Subscriptions", liveMetric("buxmeUsers")),
      metricCard("MRR", liveMetric("mrr")),
      metricCard("Prospects", liveMetric("prospects")),
      metricCard("Replies", liveMetric("replies")),
      metricCard("Tasks", liveMetric("tasksActive")),
      metricCard("Approvals", liveMetric("approvals")),
      metricCard("AI spend", liveMetric("aiSpend")),
      metricCard("Open orders", liveMetric("orders")),
    ]),
    el("div", { class: "core" }, [
      el("canvas", { width: "360", height: "360", "aria-hidden": "true" }),
      el("button", {
        class: "orb talk hero-orb",
        type: "button",
        "data-state": state.muted ? "muted" : state.orb,
        "aria-label": state.muted ? "Jarvis is muted" : "Talk to Jarvis",
        onclick: () => { if (state.muted) return; state.handsFree = true; state.voiceOn = true; unlockAudio(); state.error = ""; startListening({ fresh: true }); },
      }),
      el("p", { id: "orb-label", class: "muted" }, [mapOrbState(state.orb)]),
    ]),
    el("div", { class: "side-stack" }, [modelRouterPanel(), agentsPanel()]),
    el("div", { class: "biz-row" }, [
      el("article", { class: "biz-card", "data-biz": "buxme", onclick: () => { state.section = "Buxme"; render(); } }, [
        el("strong", {}, ["Buxme"]),
        el("p", {}, [desk?.businesses?.buxme?.answer || "Metrics unavailable until Stripe connects."]),
      ]),
      el("article", { class: "biz-card", "data-biz": "agency", onclick: () => { state.section = "Agency"; render(); } }, [
        el("strong", {}, ["Vexora Digital"]),
        el("p", {}, [desk?.businesses?.agency?.answer || "Agency research and demos."]),
      ]),
      el("article", { class: "biz-card", "data-biz": "drivenest", onclick: () => { state.section = "DriveNest"; render(); } }, [
        el("strong", {}, ["DriveNest Auto Care"]),
        el("p", {}, [desk?.businesses?.drivenest?.answer || "Supplier metrics unavailable until Shopify connects."]),
      ]),
    ]),
    el("div", { class: "bottom-row panel" }, [
      el("div", {}, [
        el("p", { class: "kicker" }, ["Priority tasks"]),
        (state.tasks || []).filter(t => t.status === "proposed" || t.status === "approved" || t.status === "running").slice(0, 4).map(task => el("p", {}, [`${STATUS_LABEL[task.status] || task.status}: ${task.title}`])).concat(
          (state.tasks || []).some(t => t.status === "proposed" || t.status === "approved" || t.status === "running") ? [] : [el("p", { class: "muted" }, ["No priority task queued."])]
        ),
      ]),
      el("div", {}, [
        el("p", { class: "kicker" }, ["Next actions"]),
        el("p", {}, [next]),
        waiting.slice(0, 3).map(item => el("p", { class: "muted" }, [item.title])),
      ]),
      el("div", {}, [
        el("p", { class: "kicker" }, ["Recorded results"]),
        outcomeBlock("Failed", ["failed", "blocked"], "No failed or blocked task is stored."),
        outcomeBlock("Decisions", ["rejected", "approved"], "No approval decision is stored."),
        outcomeBlock("Completed", ["completed"], "No completed task is stored."),
        el("p", { class: "kicker" }, ["Live activity"]),
        recent.length ? recent.map(entry => el("p", {}, [`${formatTime(entry.at)} · ${entry.message}`])) : [el("p", { class: "muted" }, ["Nothing has been recorded."])],
      ]),
    ]),
  ]);
}
function renderDiscovery() {
  const report = state.desk?.report;
  const area = el("input", { "aria-label": "Add a city to the nationwide route", maxlength: "80", value: state.discoveryArea || state.desk?.discoveryArea || "" });
  const prospects = report?.prospects || [];
  return [
    el("h3", {}, ["Find businesses"]),
    el("p", { class: "muted" }, ["Jarvis matches a business by name and street address or phone, then checks the website. A blank map field is not a missing website. It saves an opportunity only after that check, and it does not contact anyone."]),
    field("City", area),
    button("Find businesses", async () => {
      const typed = area.value.trim();
      state.discoveryArea = typed;
      state.error = "";
      try {
        const result = await api("/api/discovery", { method: "POST", body: { area: typed } });
        await refresh();
        state.discoveryArea = "";
        state.notice = result.report?.accomplished?.[0] || "Search saved. Nothing was sent.";
      } catch (error) {
        state.discoveryArea = typed;
        state.error = error.message;
      }
      render();
    }, "primary"),
    el("h3", {}, ["Pipeline"]),
    el("p", {}, [pipelineText(report?.pipeline)]),
    el("h3", {}, ["Prospects"]),
    prospects.length ? el("div", { class: "list" }, prospects.map(item => el("article", { class: "item" }, [
      el("strong", {}, [`${item.industry}: ${item.name}`]),
      el("p", {}, [`${item.evidence} Not contacted. Not revenue.`]),
      osmLink(item.sourceUrl),
    ]))) : el("p", { class: "muted" }, ["No discovered prospect is saved."]),
    report?.offer ? el("article", { class: "item" }, [
      el("h3", {}, [report.offer.title]),
      el("p", {}, [report.offer.body]),
      el("p", { class: "muted" }, ["The price is blank. Nothing was sent. This is not revenue."]),
    ]) : null,
  ];
}
function renderDesk(id) {
  const names = { buxme: "buxme", "website-agency": "agency", drivenest: "drivenest" };
  const key = names[id] || id;
  const card = state.desk?.businesses?.[key];
  const saved = (state.businesses || []).find(item => item.id === id);
  const drafts = (saved?.drafts || []).filter(draft => draft.kind !== "offer" && (draft.status === "needs-christian" || draft.status === "draft"));
  const working = (state.tasks || []).filter(task => task.status === "running" || task.status === "approved");
  const blocked = (state.desk?.report?.blocked || []).find(line => id === "buxme" ? line.startsWith("Buxme") : id === "drivenest" ? line.includes("DriveNest") : false);
  return el("section", { class: "panel" }, [
    el("h2", {}, [card?.question || "This workspace"]),
    el("h3", {}, ["What Jarvis did"]),
    el("p", {}, [card?.answer || "This source has not reported yet."]),
    card?.blocker ? el("p", { class: "error" }, [card.blocker]) : null,
    id === "buxme" ? el("p", {}, [blocked || "Buxme publishing, signups, and subscriptions are not connected. No campaign was ranked or created."]) : null,
    id === "drivenest" ? el("p", {}, [blocked || "No verified supplier page with a delivered cost and shipping cost is on file. No DriveNest product was recommended."]) : null,
    ...(id === "website-agency" ? renderDiscovery() : []),
    el("p", { class: "muted" }, [card?.recovery || ""]),
    el("h3", {}, ["Working on"]),
    working.length ? el("div", { class: "list" }, working.map(task => el("p", {}, [`${task.status}: ${task.title}`]))) : el("p", { class: "muted" }, ["Nothing is running."]),
    id === "website-agency" ? renderQuoteForm() : null,
    el("h3", {}, ["Needs your decision"]),
    ...drafts.map(draft => el("article", { class: draft.id === state.focusDraft ? "item focus" : "item", id: `draft-${draft.id}` }, [
      el("h3", {}, [draft.title]),
      el("p", { class: "muted" }, [formatTime(draft.createdAt)]),
      el("p", {}, [draft.body]),
      (state.desk?.waiting || []).find(item => item.id === draft.id)?.sharePath
        ? el("p", { class: "muted" }, [`Prospect link: ${location.origin}${(state.desk.waiting || []).find(item => item.id === draft.id).sharePath}`])
        : null,
      button("Approve response", async () => {
        state.error = "";
        try {
          const result = await api(`/api/drafts/${draft.id}/approval`, { method: "POST", body: { action: "outreach" } });
          await refresh();
          state.notice = result.previewPath
            ? `Approved. Nothing was sent. The prospect can open ${location.origin}${result.previewPath}`
            : "Saved. No external account was changed.";
        } catch (error) { state.error = error.message; }
        render();
      }, "primary"),
      (state.desk?.waiting || []).some(item => item.id === draft.id && item.previewId) ? button("Open preview", () => { openPreview(draft.id); render(); }) : null,
    ])),
    drafts.length ? null : el("p", { class: "muted" }, ["No decision is waiting."]),
  ]);
}
function renderQuoteForm() {
  const fields = {
    prospect: el("input", { "aria-label": "Prospect", maxlength: "80" }),
    scope: el("input", { "aria-label": "Scope", maxlength: "120" }),
    price: el("input", { "aria-label": "Approved price", maxlength: "40" }),
    deadline: el("input", { "aria-label": "Deadline", maxlength: "80" }),
    next: el("input", { "aria-label": "Next step", maxlength: "120" }),
  };
  return el("form", { onsubmit: async event => {
    event.preventDefault();
    state.error = "";
    try {
      await api("/api/quotes", { method: "POST", body: {
        prospect: fields.prospect.value,
        scope: fields.scope.value,
        price: fields.price.value,
        deadline: fields.deadline.value,
        next: fields.next.value,
      } });
      await refresh();
      state.notice = "Quote saved. Nothing was sent and no call was placed.";
    } catch (error) { state.error = error.message; }
    render();
  } }, [
    el("h3", {}, ["Approved quote"]),
    el("p", { class: "muted" }, ["Enter the terms you approved. Jarvis uses them only after that prospect accepts."]),
    field("Prospect", fields.prospect),
    field("Scope", fields.scope),
    field("Price", fields.price),
    field("Deadline", fields.deadline),
    field("Next step", fields.next),
    el("button", { class: "primary", type: "submit" }, ["Save quote"]),
  ]);
}
function renderChat() {
  const box = el("textarea", { "aria-label": "Message Jarvis", maxlength: "2000", rows: phoneMode() ? "2" : "4" });
  return el("div", { class: "panel chat-panel" }, [
    phoneMode() ? null : el("div", { class: "thread", "aria-live": "polite" }, state.messages.map(bubble)),
    el("div", { class: "composer" }, [
      box,
      button("Send", async () => {
        const text = box.value.trim();
        if (!text) return;
        unlockAudio();
        try {
          const data = await api("/api/chat", { method: "POST", body: { text } });
          state.messages = data.messages;
          render();
          if (state.voiceOn) await speak(data.reply);
        } catch (error) { state.error = error.message; render(); }
      }, "primary"),
    ]),
  ]);
}
function verifyNotice(verified = {}) {
  const names = ["gmail", "resend", "twilio", "shopify", "stripe", "outreach"];
  const parts = names.map(name => {
    const item = verified[name];
    if (!item) return null;
    const ready = item.connected === true || /accepted|answered|ready/i.test(item.reason || "");
    return `${name}: ${ready ? "ready" : (item.reason || "not ready")}`;
  }).filter(Boolean);
  return parts.length
    ? `Checked ${parts.length} providers. ${parts.join(" · ")}. Secrets were not shown.`
    : "No provider answers were returned. Missing items stay listed in Guided setup.";
}
function renderIntegrations() {
  const ready = state.integrations?.ready || {};
  const links = state.integrations?.links || {};
  const guide = state.integrations?.guide || { steps: [], missing: [] };
  const activation = state.integrations?.activation || guide.activation || {};
  const step = guide.steps[state.setupStep || 0] || guide.steps[0];
  const fields = step?.fields || [];
  if (state.setupField >= fields.length) state.setupField = 0;
  const focusName = phoneMode() ? fields[state.setupField || 0] : null;
  const postal = el("input", { "aria-label": "Postal address", maxlength: "200", value: state.integrations?.postal || "", autocomplete: "street-address" });
  const inbox = el("input", { "aria-label": "Agency inbox", maxlength: "120", inputmode: "email", autocomplete: "email" });
  const fromEmail = el("input", { "aria-label": "From email", maxlength: "120", inputmode: "email", autocomplete: "email" });
  const composio = el("input", { type: "password", "aria-label": "Composio key", maxlength: "200", autocomplete: "off" });
  const shopify = el("input", { type: "password", "aria-label": "Shopify admin token", maxlength: "200", autocomplete: "off" });
  const supplierCost = el("input", { "aria-label": "Supplier delivered cost", maxlength: "40", placeholder: "49.00", inputmode: "decimal" });
  const shippingCost = el("input", { "aria-label": "Supplier shipping", maxlength: "40", placeholder: "8.50", inputmode: "decimal" });
  const supplierUrl = el("input", { "aria-label": "Supplier page", maxlength: "300", placeholder: "https://", inputmode: "url" });
  const buxmeSource = el("input", { "aria-label": "Buxme source URL", maxlength: "300", placeholder: "https://", inputmode: "url" });
  const sid = el("input", { "aria-label": "Twilio account SID", maxlength: "34", autocomplete: "off" });
  const token = el("input", { type: "password", "aria-label": "Twilio auth token", maxlength: "80", autocomplete: "off" });
  const fromPhone = el("input", { "aria-label": "Twilio phone number", maxlength: "20", placeholder: "+1", inputmode: "tel" });
  const verified = el("input", { "aria-label": "Verified owner phone", maxlength: "20", placeholder: "+1", inputmode: "tel" });
  const inputs = { postal, inbox, fromEmail, composioKey: composio, shopifyToken: shopify, supplierCost, shippingCost, supplierUrl, buxmeSource, twilioSid: sid, twilioToken: token, twilioFrom: fromPhone, verifiedPhone: verified };
  const labels = { postal: "Postal address", inbox: "Agency inbox", fromEmail: "From email", composioKey: "Composio key after OAuth", shopifyToken: "Shopify Admin API token", supplierCost: "Delivered supplier cost (USD)", shippingCost: "Shipping you already pay (USD)", supplierUrl: "Public supplier page", buxmeSource: "Buxme footage or screenshot URL", twilioSid: "Twilio account SID", twilioToken: "Twilio auth token", twilioFrom: "Twilio phone number", verifiedPhone: "Verified owner phone" };
  async function saveAndVerify() {
    try {
      const result = await api("/api/integrations", { method: "POST", body: {
        postal: postal.value, inbox: inbox.value, fromEmail: fromEmail.value, composioKey: composio.value, shopifyToken: shopify.value, supplierCost: supplierCost.value, shippingCost: shippingCost.value, supplierUrl: supplierUrl.value, buxmeSource: buxmeSource.value,
        twilioSid: sid.value, twilioToken: token.value, twilioFrom: fromPhone.value, verifiedPhone: verified.value,
      } });
      state.integrations = result;
      const nextNeeded = (result.guide?.steps || []).findIndex(item => !item.ready);
      if (nextNeeded >= 0) {
        state.setupStep = nextNeeded;
        state.setupField = 0;
      }
      state.notice = ["Saved. Keys stay on the server.", verifyNotice(result.verified)].filter(Boolean).join(" ");
      if (step && !result.guide?.steps?.find(item => item.id === step.id)?.ready) state.notice = `${state.notice} Still missing: ${step.missing || "complete this step."}`;
      else if (nextNeeded >= 0) state.notice = `${state.notice} Advanced to the next unfinished step.`;
    } catch (error) { state.error = error.message; }
    render();
  }
  const visibleFields = focusName ? [focusName] : fields;
  return [
    el("h2", {}, ["Guided setup"]),
    el("p", { class: "muted" }, ["iPhone path: authorize on the provider page, come back, paste one value, Save and verify. Secrets never reappear."]),
    el("div", { class: "conn-row" }, (guide.steps.length ? guide.steps : [{ id: "postal", title: "Postal", ready: ready.postal }, { id: "gmail", title: "Inbox", ready: ready.composio || ready.inbox }, { id: "shopify", title: "Shopify", ready: ready.shopify }, { id: "twilio", title: "Phone", ready: ready.twilio }]).map((item, index) => el("button", {
      type: "button", class: "conn", "data-on": item.ready ? "yes" : "no", onclick: () => { state.setupStep = index; state.setupField = 0; render(); },
    }, [`${item.title || item.id} ${item.ready ? "ready" : "needed"}`]))),
    guide.missing?.length ? el("p", { class: "meta" }, [`Still needed: ${guide.missing.map(item => item.title).join(", ")}.`]) : el("p", { class: "ok" }, ["All four owner connections are marked ready."]),
    step ? el("article", { class: "panel setup-card" }, [
      el("h3", {}, [`Step ${(state.setupStep || 0) + 1}: ${step.title}`]),
      el("p", {}, [step.ready ? "Connected." : step.missing]),
      el("p", { class: "muted" }, [step.note]),
      step.authUrl ? button(step.mode === "oauth" ? "Authorize on provider page" : "Open provider console", () => { location.assign(step.authUrl); }, "primary") : null,
      step.authUrl ? el("p", { class: "muted" }, ["After authorize, return here and paste the token or key."]) : null,
      focusName ? el("p", { class: "meta" }, [`Field ${(state.setupField || 0) + 1} of ${fields.length}`]) : null,
      ...visibleFields.map(name => el("div", { class: "setup-field" }, [field(labels[name] || name, inputs[name])])),
      el("div", { class: "row" }, [
        button("Save and verify", saveAndVerify, "primary"),
        phoneMode() && fields.length > 1 ? button((state.setupField || 0) + 1 < fields.length ? "Next field" : "First field", () => {
          state.setupField = ((state.setupField || 0) + 1) % fields.length;
          render();
        }) : null,
        button("Next step", () => { state.setupStep = Math.min((state.setupStep || 0) + 1, Math.max((guide.steps?.length || 1) - 1, 0)); state.setupField = 0; render(); }),
      ]),
    ]) : null,
    el("article", { class: "panel setup-card" }, [
      el("h3", {}, [activation.title || "Hosted autonomy"]),
      el("p", {}, ["This agent cannot write GitHub Actions secrets (403). Complete these on your phone or laptop:"]),
      el("ol", { class: "setup-list" }, (activation.steps || []).map(item => el("li", {}, [item]))),
      el("div", { class: "row" }, [
        activation.vercelEnv ? link("Vercel CRON_SECRET", activation.vercelEnv) : null,
        activation.actionsSecrets ? link("GitHub Actions secrets", activation.actionsSecrets) : null,
        activation.workflow ? link("Run autonomy tick", activation.workflow) : null,
      ].filter(Boolean)),
    ]),
    el("p", {}, [link("Shopify apps", links.shopifyApps || links.shopify), " · ", link("Twilio numbers", links.twilioNumbers || links.twilio), " · ", link("Composio", links.composio), " · ", link("Resend", links.resend), " · ", link("Vercel", links.vercel)]),
    button("Test all connections", async () => {
      try {
        const result = await api("/api/integrations/test", { method: "POST", body: {} });
        state.notice = verifyNotice(result);
        if (result.guide) state.integrations = { ...(state.integrations || {}), guide: result.guide, ready: result.guide.ready || state.integrations?.ready, links, activation: result.guide.activation || activation };
      } catch (error) { state.error = error.message; }
      render();
    }),
    button("Continue research", async () => {
      try {
        const result = await api("/api/operator/run", { method: "POST", body: {} });
        const created = result.checks?.autonomy?.created;
        state.notice = created != null
          ? `Autonomous tasks queued: ${created}. ${result.checks?.research?.note || result.reason || ""}`
          : (result.checks?.research?.note || result.reason || "Check finished.");
        await refresh();
      } catch (error) { state.error = error.message; }
      render();
    }),
  ];
}
function link(label, href) {
  return el("a", { href: href || "https://buxme.co/jarvis", target: "_blank", rel: "noreferrer" }, [label]);
}
function voiceDiagnostics() {
  const diag = state.voiceDiag || {};
  const recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  return el("div", { class: "list" }, [
    el("h3", {}, ["Voice diagnostics"]),
    el("p", {}, [`Microphone: ${diag.microphone || "Not started"}`]),
    el("p", {}, [`Speech recognition: ${recognition ? (diag.recognition || "Available") : "Unavailable in this browser"}`]),
    el("p", {}, [`Text to speech: ${diag.tts || "Unchecked"} · ${state.services?.speech?.neural ? "neural provider allowed" : "device fallback"}`]),
    el("p", {}, [`Playback: ${diag.playback || "Idle"}${diag.lastBytes ? ` · ${diag.lastBytes} audio bytes` : ""}`]),
    el("p", {}, [`Last engine: ${diag.lastEngine || "none"}`]),
    diag.lastError ? el("p", { class: "danger" }, [diag.lastError]) : el("p", { class: "muted" }, ["No voice error recorded in this session."]),
  ]);
}
function renderMemory() {
  const query = String(state.memoryQuery || "").toLowerCase();
  const rows = (state.memoryRows || []).filter(item => !query || String(item.text || "").toLowerCase().includes(query));
  const draft = el("input", { "aria-label": "New memory", maxlength: "500", value: state.memoryDraft || "" });
  draft.addEventListener("input", () => { state.memoryDraft = draft.value; });
  return el("section", { class: "section-body" }, [
    el("h2", {}, ["Memory"]),
    el("p", { class: "muted" }, ["Owner notes stored for Jarvis. Credentials are refused. Production durability follows the memory store shown in Settings."]),
    el("div", { class: "row" }, [
      draft,
      button("Save memory", async () => {
        try {
          const saved = await api("/api/memory", { method: "POST", body: { text: state.memoryDraft, kind: "instruction" } });
          state.memoryRows = saved.memory || [];
          state.memoryDraft = "";
          state.notice = "Memory saved.";
        } catch (error) { state.error = error.message; }
        render();
      }, "primary"),
    ]),
    el("input", {
      "aria-label": "Search memory",
      placeholder: "Search memory",
      oninput: event => { state.memoryQuery = event.target.value; render(); },
    }),
    rows.length ? rows.slice().reverse().map(item => {
      const editing = state.memoryEdit === item.id;
      const box = editing ? el("input", { "aria-label": "Edit memory", value: item.text, maxlength: "500" }) : null;
      return el("article", { class: "item" }, [
        el("p", { class: "muted" }, [`${formatTime(item.at)} · ${item.kind || "note"}`]),
        editing ? box : el("p", {}, [item.text]),
        el("div", { class: "row" }, [
          editing ? button("Save", async () => {
            try {
              const saved = await api(`/api/memory/${item.id}`, { method: "POST", body: { text: box.value } });
              state.memoryRows = saved.memory || [];
              state.memoryEdit = "";
            } catch (error) { state.error = error.message; }
            render();
          }, "primary") : button("Edit", () => { state.memoryEdit = item.id; render(); }),
          button("Delete", async () => {
            try {
              const saved = await api(`/api/memory/${item.id}`, { method: "DELETE" });
              state.memoryRows = saved.memory || [];
            } catch (error) { state.error = error.message; }
            render();
          }, "warn"),
        ]),
      ]);
    }) : el("p", { class: "muted" }, [state.memoryRows ? "No matching memory." : "Open this tab to load stored memory."]),
  ]);
}
function renderTesting() {
  return el("section", { class: "section-body" }, [
    el("h2", {}, ["Testing and diagnostics"]),
    el("p", { class: "muted" }, ["This screen shows checks this browser and this server have actually recorded. It does not mark a suite passed unless a CI run did."]),
    voiceDiagnostics(),
    el("p", {}, [el("a", { href: "https://github.com/cgoller99/budgetos/actions" }, ["GitHub Actions runs"])]),
    el("p", { class: "muted" }, [deskWait()]),
    el("p", { class: "muted" }, [`Memory store: ${state.desk?.persistence || state.services?.persistence?.mode || "unknown"}`]),
    el("p", { class: "muted" }, [`AI: ${opsStatus().text}`]),
    button("Reload diagnostics", async () => {
      try {
        const report = await api("/api/voice/diagnostics");
        state.notice = report.neural
          ? `Neural voice is allowed. Last audio ${report.last?.ok ? `${report.last.bytes} bytes` : "not generated on this server yet"}.`
          : (report.reason || "Neural voice is not connected.");
        state.voiceDiag.tts = report.neural ? "Provider allowed" : "Provider unavailable";
        if (report.last?.error) state.voiceDiag.lastError = report.last.error;
        if (report.last?.bytes) state.voiceDiag.lastBytes = report.last.bytes;
      } catch (error) { state.error = error.message; }
      render();
    }, "primary"),
  ]);
}
function renderPanel() {
  if (state.section === "Preview" && state.focusPreview) {
    return el("section", { class: "panel" }, [
      el("h2", {}, ["Website preview"]),
      el("p", { class: "muted" }, [`${location.origin}${base}/preview/${state.focusPreview}`]),
      el("iframe", { class: "preview-frame", title: "Website preview", src: `${base}/preview/${state.focusPreview}` }),
      button("Back to Agency", () => { state.section = "Agency"; render(); }),
    ]);
  }
  if (state.section === "Home") return renderHome();
  if (state.section === "Buxme") return renderDesk("buxme");
  if (state.section === "Agency") return renderDesk("website-agency");
  if (state.section === "DriveNest") return renderDesk("drivenest");
  if (state.section === "Overview") {
    const counts = state.status?.counts || {};
    return el("section", { class: "grid" }, [
      stat("Recorded tasks", counts.tasks ?? 0, "Stored in this Jarvis app"),
      stat("Waiting for approval", counts.proposed ?? 0, "Not started"),
      stat("Running", counts.running ?? 0, "Claimed by the worker"),
      stat("Completed here", counts.completed ?? 0, "No external action is implied"),
      stat("Buxme metrics", "Not connected", "No revenue is shown"),
      el("article", { class: "panel" }, [
        el("h2", {}, ["What is true right now"]),
        el("p", {}, [connectionText()]),
        el("p", { class: "muted" }, [routeText()]),
        state.status?.lastError ? el("p", { class: "error" }, [`${state.status.lastError.model || "model"}: ${state.status.lastError.message}`]) : null,
        el("p", { class: "muted" }, ["DriveNest store performance is not connected. Agency outreach is drafted only when you enter the facts."]),
      ]),
    ]);
  }
  if (state.section === "Chat") {
    const box = el("textarea", { "aria-label": "Message Jarvis", maxlength: "2000" });
    return el("section", { class: "panel" }, [
      el("div", { class: "thread", "aria-live": "polite" }, state.messages.map(bubble)),
      el("div", { class: "composer" }, [box, el("div", { class: "row" }, [
        button("Send", async () => {
          const text = box.value.trim();
          if (!text) return;
          state.error = "";
          unlockAudio();
          try {
            const data = await api("/api/chat", { method: "POST", body: { text } });
            state.messages = data.messages;
            box.value = "";
            render();
            if (state.voiceOn) await speak(data.reply);
          } catch (error) { state.error = error.message; render(); }
        }, "primary"),
        button(state.voiceOn ? "Voice replies on" : "Speak replies", () => { state.voiceOn = !state.voiceOn; if (state.voiceOn) unlockAudio(); render(); }),
        button("Replay last reply", async () => {
          const last = state.messages.filter(message => message.role === "assistant").at(-1);
          if (!last) { state.error = "There is no reply to replay."; render(); return; }
          unlockAudio();
          await speak(last.content);
        }),
      ])]),
    ]);
  }
  if (state.section === "Voice") {
    const box = el("textarea", { "aria-label": "Words to send when the microphone is unavailable", maxlength: "2000" });
    return el("section", { class: "panel" }, [
      el("h2", {}, ["Speak and listen"]),
      el("p", { class: "muted" }, ["Tap Listen, speak, and Jarvis answers out loud. If recognition is unavailable, type the same words. Interrupt stops playback immediately."]),
      el("div", { class: "thread", "aria-live": "polite" }, state.messages.slice(-6).map(bubble)),
      el("div", { class: "row" }, [
        button("Listen", () => { unlockAudio(); state.error = ""; startListening({ fresh: true }); }, "primary"),
        button("Interrupt", interruptSpeech, "warn"),
        button(state.handsFree ? "Hands-free on" : "Hands-free off", () => { state.handsFree = !state.handsFree; unlockAudio(); render(); }),
      ]),
      box,
      button("Send typed speech", () => handleTranscript(box.value), "primary"),
    ]);
  }
  if (state.section === "Tasks" || state.section === "Agents") {
    const title = el("input", { "aria-label": "Task title", maxlength: "180" });
    const detail = el("textarea", { "aria-label": "Task notes", maxlength: "4000" });
    const business = el("select", { "aria-label": "Business" }, [
      el("option", { value: "buxme" }, ["Buxme"]),
      el("option", { value: "website-agency" }, ["Website-building agency"]),
      el("option", { value: "drivenest" }, ["DriveNest Auto Care"]),
    ]);
    return el("section", { class: "panel" }, [
      el("h2", {}, [state.section === "Agents" ? "Authorized worker" : "Tasks"]),
      el("p", { class: "muted" }, [queueText()]),
      el("p", { class: "muted" }, ["The worker uses the same model router as chat when a spending cap is authorized. Publishing, spending, outreach, and deploys stay blocked."]),
      field("Title", title), field("Notes", detail), field("Business", business),
      el("div", { class: "row" }, [
        button("Create task", async () => {
          try {
            await api("/api/tasks", { method: "POST", body: { title: title.value, detail: detail.value, business: business.value } });
            state.notice = "Task proposed. It has not been executed.";
            await refresh();
          } catch (error) { state.error = error.message; }
          render();
        }, "primary"),
        button("Suggest tasks", () => act("/api/suggestions", {})),
        button("Run worker", () => act("/api/worker/run", {}), "primary"),
      ]),
      el("div", { class: "list" }, state.tasks.length ? state.tasks.map(taskCard) : [el("p", { class: "muted" }, ["No tasks yet."])]),
    ]);
  }
  if (state.section === "Business") {
    return el("section", { class: "list" }, state.businesses.map(business => {
      const name = el("input", { "aria-label": `${business.name} lead name`, maxlength: "80" });
      const url = el("input", { "aria-label": `${business.name} lead URL`, placeholder: "https://" });
      const note = el("textarea", { "aria-label": `${business.name} facts` });
      return el("article", { class: "panel" }, [
        el("h2", {}, [business.name]),
        el("p", {}, [business.summary]),
        el("p", { class: "pill" }, ["Metrics: not connected"]),
        field("Lead or product", name), field("URL", url), field("Facts you want used", note),
        el("div", { class: "row" }, [
          button("Save lead", async () => {
            try {
              await api("/api/leads", { method: "POST", body: { business: business.id, name: name.value, url: url.value, note: note.value } });
              state.notice = "Lead recorded. Nobody was contacted.";
              await refresh();
            } catch (error) { state.error = error.message; }
            render();
          }),
          button("Save draft", async () => {
            try {
              await api("/api/drafts", { method: "POST", body: { business: business.id, kind: business.id === "drivenest" ? "listing" : "outreach", title: name.value || "Draft", notes: note.value } });
              state.notice = "Draft saved. It was not sent.";
              await refresh();
            } catch (error) { state.error = error.message; }
            render();
          }, "primary"),
        ]),
        ...business.leads.map(lead => el("div", { class: "item" }, [
          el("strong", {}, [lead.name]),
          el("p", { class: "muted" }, [lead.source === "openstreetmap" ? `${lead.stage} · OpenStreetMap · not contacted · not revenue` : `${lead.stage} · recorded by you · not contacted by Jarvis`]),
          el("div", { class: "row" }, ["drafted", "responded", "closed"].map(stage => button(`Record ${stage}`, () => act(`/api/leads/${lead.id}/stage`, { stage })))),
        ])),
        ...business.drafts.map(draft => el("div", { class: "item" }, [
          el("strong", {}, [draft.title]),
          el("p", {}, [draft.body]),
          el("div", { class: "row" }, [
            button("Ask approval to publish", () => act(`/api/drafts/${draft.id}/approval`, { action: "publish" })),
            button("Ask approval for outreach", () => act(`/api/drafts/${draft.id}/approval`, { action: "outreach" })),
          ]),
        ])),
      ]);
    }));
  }
  if (state.section === "Services") {
    const entries = Object.entries(state.services || {});
    return el("section", { class: "list" }, entries.map(([name, service]) => el("article", { class: "panel" }, [
      el("h2", {}, [name]),
      el("p", {}, [service.note || service.spendNote || ""]),
      el("p", { class: "pill" }, [serviceLabel(name, service)]),
      button("Show setup", () => { state.setup = state.setup === name ? "" : name; render(); }),
      state.setup === name ? el("p", {}, [`Set these environment variables on the Jarvis host: ${(service.requiredEnv || []).join(", ") || "None. This connector is intentionally absent."}`]) : null,
    ])));
  }
  if (state.section === "Memory") return renderMemory();
  if (state.section === "Testing") return renderTesting();
  if (state.section === "History") {
    return el("section", { class: "panel list" }, [
      el("h2", {}, ["Execution history"]),
      button("Refresh", async () => { try { await refresh(); } catch (error) { state.error = error.message; } render(); }),
      ...(state.logs.length ? state.logs.slice().reverse().map(entry => el("p", { class: "item" }, [`${formatTime(entry.at)} · ${entry.message}`])) : [el("p", { class: "muted" }, ["No log entries yet."])]),
    ]);
  }
  if (state.section === "Trading") return renderTrading();
  if (state.section === "Marketing") {
    return el("section", { class: "section-body" }, [
      el("h2", {}, ["Marketing"]),
      el("p", { class: "muted" }, ["Buxme marketing drafts and recorded publishing status. Drafts are not counted as published."]),
      el("article", { class: "item" }, [
        el("h3", {}, ["Buxme native video draft"]),
        button("Refresh video draft", loadMarketingReview),
        ...(state.marketingReview ? [
          el("p", {}, [state.marketingReview.draft.caption]),
          el("p", {class:"muted"}, ["Instagram @buxmeapp · " + formatTime(state.marketingReview.draft.publishAt) + " · AI disclosure enabled · quoted 0 credits"]),
          el("p", {class:"muted"}, ["Video SHA-256: " + state.marketingReview.draft.sha256]),
          el("p", {}, [state.marketingReview.state === "approved" ? "Approval recorded. Publication is not started." : "Awaiting your quality review."]),
          ...(state.marketingReview.state === "awaiting_review" ? [button("Record approval", async () => {
            const current = state.marketingReview;
            if (!confirm("I have watched the exact video, reviewed the caption and account, and approve the proposed publication time at zero quoted credits. This records approval only.")) return;
            try {state.marketingReview=(await api("/api/marketing-review",{method:"POST",body:{action:"approve",digest:current.digest,reviewed:true}})).review;} catch(e){state.error=e.message;}
            render();
          },"primary")] : [])
        ] : [el("p", {class:"muted"}, ["Refresh to check for a signed draft from the PC."])]),
      ]),
      renderDesk("buxme"),
    ]);
  }
  if (state.section === "Automations") {
    const autonomy = state.status?.autonomy || {};
    return el("section", { class: "section-body" }, [
      el("h2", {}, ["Automations"]),
      el("p", {}, [autonomy.note || "Autonomy status unavailable."]),
      el("p", {}, [hostedLine(autonomy)]),
      el("p", { class: "muted" }, [autonomy.nextTickAt ? `Planned next run ${formatTime(autonomy.nextTickAt)}. ${autonomy.nextTickLabel || "This time is not a completed run."}` : "No next run is recorded."]),
      el("p", { class: "muted" }, [autonomy.schedule || "The GitHub and Vercel schedules are plans until a run is recorded."]),
      el("div", { class: "row" }, [
        button("Work now", () => maybeTick(true), "primary"),
        button("Suggest tasks", () => act("/api/suggestions", {})),
        button("Run worker", () => act("/api/worker/run", {})),
      ]),
      el("p", { class: "muted" }, [queueText()]),
    ]);
  }
  if (state.section === "Approvals") {
    const waiting = state.desk?.waiting || [];
    const proposed = (state.tasks || []).filter(task => task.status === "proposed");
    return el("section", { class: "section-body" }, [
      el("h2", {}, ["Approvals"]),
      waiting.length ? waiting.map(item => el("article", { class: "item" }, [
        el("strong", {}, [item.title]),
        button("Open", () => { openDraft(item.id); render(); }, "primary"),
      ])) : el("p", { class: "muted" }, ["No draft is waiting."]),
      proposed.length ? proposed.map(taskCard) : el("p", { class: "muted" }, ["No proposed task awaits approval."]),
    ]);
  }
  if (state.section === "Settings") {
    const gates = state.gates || {};
    const inputs = Object.keys(gates).map(key => {
      const input = el("input", { type: "checkbox", checked: gates[key] ? "checked" : null, "aria-label": key });
      input.checked = Boolean(gates[key]);
      input.dataset.gate = key;
      return el("label", {}, [input, ` Require approval for ${key}`]);
    });
    return el("section", { class: "section-body" }, [
      el("h2", {}, ["Status"]),
      el("p", { class: state.status?.connection?.connected ? "ok" : "meta" }, [connectionText()]),
      el("p", { class: "muted" }, [`Memory store: ${serviceLabel("persistence", state.services?.persistence || {})}. ${state.services?.persistence?.note || ""}`]),
      el("p", { class: "muted" }, [`AI auth: ${state.services?.aiGateway?.auth || state.status?.connection?.auth || "none"}. ${state.services?.spendCeiling?.note || "The AI ceilings are $3 per day and $30 per month."}`]),
      el("p", { class: "muted" }, [state.services?.inbox?.reason || state.services?.inbox?.replyRoute || "The inbox check runs with the daily cron and when you open Jarvis."]),
      el("p", {}, [el("a", { href: `${base}/trading` }, ["Open Trading Intelligence"]), " · paper-only, isolated from Buxme funds."]),
      el("h2", {}, ["Voice"]),
      el("p", { class: "muted" }, [`Neural British voice: ${state.services?.speech?.neural ? "on (fable via AI Gateway)" : "waiting on AI Gateway · device British fallback"}. ${state.services?.speech?.note || ""}`]),
      button("Preview voice", () => { unlockAudio(); speak("Jarvis online. This is a voice preview. No real money is in use."); }, "primary"),
      voiceDiagnostics(),
      el("h2", {}, ["Persistent memory"]),
      el("p", { class: "muted" }, [`Mode: ${state.desk?.persistence || state.services?.persistence?.mode || "unknown"} · ${(state.desk?.memory || []).length} recent notes.`]),
      (state.desk?.memory || []).slice(-4).reverse().map(item => el("p", { class: "muted" }, [item.text])),
      el("h3", {}, ["Owner authorization still required"]),
      el("ol", { class: "setup-list" }, [
        el("li", {}, [link("Vercel env vars", "https://vercel.com/cgoller99s-projects/budgetos/settings/environment-variables"), " — confirm AI Gateway / OIDC for Production so chat and neural fable voice come online. Optional JARVIS_DAILY_REQUEST_CAP (defaults to 40). The approved ceilings are $3 per day and $30 per month, with a $1 per day target and monthly alerts at $15, $25, and $28. Leave JARVIS_DAILY_SPEND_CENTS and JARVIS_MONTHLY_SPEND_CENTS unset. A higher value is ignored. Leave JARVIS_ENABLE_NEURAL_SPEECH unset."]),
        el("li", {}, [link("GitHub Actions secrets", "https://github.com/cgoller99/budgetos/settings/secrets/actions"), " — set CRON_SECRET to the Production value, then ", link("Run jarvis-autonomy-tick", "https://github.com/cgoller99/budgetos/actions/workflows/jarvis-autonomy-tick.yml"), " once."]),
        el("li", {}, ["Guided setup for postal, Composio/inbox, Shopify+cost, Twilio — paste one field at a time on iPhone."]),
      ]),
      renderIntegrations(),
      el("p", { class: "muted" }, [deskWait()]),
      field("Speech rate", el("input", {
        type: "range", min: "0.75", max: "1.25", step: "0.05", value: String(state.voiceRate || 1),
        oninput: event => {
          state.voiceRate = Number(event.target.value);
          try { localStorage.setItem("jarvis-voice-rate", String(state.voiceRate)); } catch { /* session only */ }
        },
      })),
      field("Volume", el("input", {
        type: "range", min: "0.2", max: "1", step: "0.05", value: String(state.voiceVolume || 1),
        oninput: event => {
          state.voiceVolume = Number(event.target.value);
          try { localStorage.setItem("jarvis-voice-volume", String(state.voiceVolume)); } catch { /* session only */ }
        },
      })),
      el("h2", {}, ["Approval gates"]),
      el("p", { class: "muted" }, ["Turning a gate off does not send email, spend money, or deploy. Those actions are still not executed from this app."]),
      ...inputs,
      button("Save permissions", async () => {
        const next = {};
        for (const input of root.querySelectorAll("[data-gate]")) next[input.dataset.gate] = input.checked;
        try { state.gates = (await api("/api/settings", { method: "POST", body: { gates: next } })).gates; state.notice = "Permissions saved."; }
        catch (error) { state.error = error.message; }
        render();
      }, "primary"),
      button("Prepare local git commit", async () => {
        try {
          const result = await api("/api/git", { method: "POST", body: { confirm: "commit-local", taskId: "not-selected", files: [] } });
          state.notice = result.reason;
        } catch (error) { state.error = error.message; }
        render();
      }),
    ]);
  }
  const counts = state.status?.counts || {};
  return el("section", { class: "panel" }, [
    el("h2", {}, ["System health"]),
    el("p", {}, [`Auth configured: ${state.services?.auth?.configured ? "yes" : "no"}`]),
    el("p", {}, [`Persistence: ${state.services?.persistence?.mode || "unknown"}`]),
    el("p", {}, [connectionText()]),
    el("p", {}, [routeText()]),
    el("p", {}, [`Speech: ${state.services?.speech?.neural ? "neural voice and device speech" : "device speech"}`]),
    el("p", {}, [`Model requests recorded today: ${state.status?.usage?.requests ?? 0}`]),
    el("p", {}, [`Provider errors recorded: ${state.status?.usage?.errors?.length ?? 0}`]),
    state.status?.lastError ? el("p", { class: "error" }, [`${state.status.lastError.model || "model"}: ${state.status.lastError.message}`]) : null,
    el("p", {}, [`Tasks: ${counts.tasks ?? 0}. Leads: ${counts.leads ?? 0}. Drafts: ${counts.drafts ?? 0}. Waiting: ${counts.waiting ?? 0}.`]),
    el("p", {}, [state.status?.autonomy?.note || "Autonomy status unavailable."]),
    state.status?.autonomy?.research?.note ? el("p", { class: "muted" }, [state.status.autonomy.research.note]) : null,
    el("p", {}, [el("a", { href: `${base}/trading` }, ["Trading Intelligence"]), " (paper BTC/ETH/SOL, no real money)."]),
    button("Refresh health", async () => { try { await refresh(); state.notice = "Health reloaded from this server."; } catch (error) { state.error = error.message; } render(); }, "primary"),
  ]);
}
function stat(label, value, detail) {
  return el("article", { class: "stat" }, [el("h2", {}, [label]), el("strong", {}, [String(value)]), el("p", { class: "muted" }, [detail])]);
}
const PHONE_TABS = ["Command", "Activity", "Businesses", "Marketing", "Inbox", "Settings"];
function phoneMode() {
  return window.matchMedia("(max-width: 899px)").matches;
}
function money(cents) {
  return Number.isInteger(cents) && cents > 0 ? `$${(cents / 100).toFixed(2)}` : "none recorded";
}
function orbCaption(voiceState) {
  if (state.muted) return "Muted";
  if (voiceState === "listening") return "Listening…";
  if (voiceState === "thinking") return "Thinking…";
  if (voiceState === "speaking") return "Speaking…";
  if (voiceState === "working") return "Working…";
  return "Tap to talk";
}

function moneyUsd(value) {
  if (value == null || Number.isNaN(Number(value))) return "—";
  return `$${Number(value).toFixed(2)}`;
}
function simulationBlock(report) {
  if (!report?.books?.length) return null;
  const cards = [...report.books, report.autonomous].filter(Boolean).map(book => {
    const row = book.windows?.walk_forward;
    if (!row) {
      return el("article", {}, [
        el("strong", {}, [book.label]),
        el("p", { class: "muted" }, [book.error || "Not executed."]),
      ]);
    }
    const tone = row.net > 0 ? "ok" : row.net < 0 ? "danger" : "muted";
    const bench = row.benchmarkPrimary?.ok
      ? `${row.benchmarkPrimary.symbol} buy-and-hold ${((row.benchmarkPrimary.returnPct || 0) * 100).toFixed(1)}%`
      : "Primary benchmark unavailable";
    return el("article", {}, [
      el("strong", {}, [`${book.label} · simulated`]),
      el("p", { class: tone }, [
        `Start ${moneyUsd(row.starting)} → ${moneyUsd(row.ending)} · net ${moneyUsd(row.net)} · ${row.trades} trades · win ${((row.winRate || 0) * 100).toFixed(0)}%`,
      ]),
      el("p", { class: "muted" }, [
        `${bench}. Excess ${row.excessReturn == null ? "—" : `${(row.excessReturn * 100).toFixed(1)}%`}. Max drawdown ${((row.maxDrawdown || 0) * 100).toFixed(1)}%. Costs ${moneyUsd(row.costs)}.`,
      ]),
    ]);
  });
  return el("section", {}, [
    el("h3", {}, ["Historical $10,000 simulation"]),
    el("p", { class: "muted" }, [
      "Five separate $2,000 books plus one independent $10,000 allocation. Walk-forward on public prices. Not the live $1,000 paper books, and not a forecast.",
    ]),
    ...cards,
  ]);
}

function renderTrading() {
  const data = state.trading;
  if (!data) {
    return el("section", { class: "section-body" }, [
      el("h2", {}, ["Trading Intelligence"]),
      el("p", { class: "muted" }, ["Loading paper-trading status…"]),
      button("Refresh trading", async () => {
        try {
          state.trading = await api("/api/trading/state");
          state.notice = "Trading status loaded.";
        } catch (error) { state.error = error.message; }
        render();
      }, "primary"),
    ]);
  }
  const portfolio = data.portfolio || {};
  return el("section", { class: "section-body" }, [
    el("h2", {}, ["Trading Intelligence"]),
    el("p", { class: data.realMoneyEnabled ? "danger" : "ok" }, [
      data.realMoneyEnabled ? "Real money unexpectedly enabled — halt." : "Paper only · isolated from Buxme funds · no AI spend",
    ]),
    el("p", { class: "muted" }, [data.isolation || ""]),
    el("p", {}, [data.researchGate?.note || "Research gate pending a backtest pass."]),
    el("div", { class: "grid" }, [
      stat("Crypto equity", moneyUsd(portfolio.equity), "Separate $1,000 book"),
      stat("Stock equity", moneyUsd(data.equityPortfolio?.equity), "Separate $1,000 book"),
      stat("Win rate", portfolio.closedCount ? `${((data.winRate || 0) * 100).toFixed(1)}%` : "—", "Crypto closed trades"),
      stat("Profit factor", data.profitFactor == null ? "—" : Number(data.profitFactor).toFixed(2), "After costs"),
      stat("Open", String((portfolio.openCount ?? 0) + (data.equityPortfolio?.openCount ?? 0)), "Both books"),
      stat("Closed", String((portfolio.closedCount ?? 0) + (data.equityPortfolio?.closedCount ?? 0)), "Both books"),
    ]),
    el("h3", {}, ["Paper books versus buy-and-hold"]),
    el("p", { class: "muted" }, [data.equityHistoryNote || "US history is limited to the free Nasdaq window."]),
    ...(data.books || []).map(book => el("article", {}, [
      el("strong", {}, [book.label]),
      el("p", {}, [`Account ${moneyUsd(book.portfolio?.equity)} · strategy ${book.strategyReturn == null ? "—" : `${(book.strategyReturn * 100).toFixed(1)}%`}`]),
      el("p", { class: "muted" }, [
        book.benchmark?.return == null
          ? (book.benchmark?.error || "Benchmark unavailable.")
          : `${book.benchmark.symbol} buy-and-hold ${((book.benchmark.return || 0) * 100).toFixed(1)}% over ${book.benchmark.bars} bars. Excess ${book.excessReturn == null ? "—" : `${(book.excessReturn * 100).toFixed(1)}%`}.`,
      ]),
    ])),
    el("p", { class: "muted" }, [
      Object.values(data.equityStrategies || {}).some(item => item.enabled === false)
        ? `Auto-disabled: ${Object.values(data.equityStrategies).filter(item => item.enabled === false).map(item => item.id).join(", ")}`
        : "No equity strategy has been auto-disabled.",
    ]),
    simulationBlock(data.simulation),
    el("div", { class: "row" }, [
      button("Run paper tick", async () => {
        try {
          const result = await api("/api/trading/tick", { method: "POST", body: {}, timeoutMs: 45000 });
          state.trading = result.dashboard || await api("/api/trading/state");
          state.notice = "Paper tick finished. No real orders.";
        } catch (error) { state.error = error.message; }
        render();
      }, "primary"),
      button("Research pass", async () => {
        try {
          await api("/api/trading/research", { method: "POST", body: {}, timeoutMs: 120000 });
          state.trading = await api("/api/trading/state");
          state.notice = "Research stored. Targets remain preliminary.";
        } catch (error) { state.error = error.message; }
        render();
      }),
      button("Open full trading desk", () => { location.assign(`${base}/trading`); }),
      button("Emergency stop", async () => {
        try {
          const result = await api("/api/trading/control", { method: "POST", body: { emergencyStop: true } });
          state.trading = result.dashboard || state.trading;
          state.notice = "Emergency stop engaged.";
        } catch (error) { state.error = error.message; }
        render();
      }, "warn"),
    ]),
    el("h3", {}, ["Strategy rankings"]),
    (data.rankings || []).length
      ? el("div", { class: "list-rows" }, data.rankings.slice(0, 8).map(row => el("article", {}, [
        el("strong", {}, [row.strategyId]),
        el("p", { class: "muted" }, [`trades ${row.trades} · WR ${((row.winRate || 0) * 100).toFixed(0)}% · PF ${row.profitFactor == null ? "—" : Number(row.profitFactor).toFixed(2)} · ${row.disabled || data.strategies?.[row.strategyId]?.enabled === false ? "disabled" : "active"}`]),
      ])))
      : el("p", { class: "muted" }, ["No rankings yet. Run Research pass."]),
    el("h3", {}, ["Recent paper activity"]),
    (data.activity || []).slice(0, 8).map(item => el("p", {}, [`${formatTime(item.at)} · ${item.message}`])),
  ]);
}

function hostedLine(autonomy = {}) {
  const result = autonomy.hostedResult;
  if (result?.finished && result.at) {
    const seconds = Number.isFinite(result.durationMs) ? ` in ${Math.max(0, Math.round(result.durationMs / 1000))}s` : "";
    const problem = result.tradingError ? ` Trading error: ${result.tradingError}` : "";
    const stored = Array.isArray(autonomy.hostedResults) ? autonomy.hostedResults.filter(item => item.finished).length : 0;
    const history = stored ? ` ${stored} finished hosted pass${stored === 1 ? " is" : "es are"} stored.` : "";
    return `Hosted pass finished ${formatTime(result.at)}${result.via ? ` via ${result.via}` : ""}${seconds}.${problem}${history} Nothing was sent.`;
  }
  if (autonomy.hostedWorker?.at) return `Hosted run started ${formatTime(autonomy.hostedWorker.at)} and its finish is not stored.`;
  return "No hosted worker run is recorded.";
}
function renderCommand() {
  const waiting = (state.desk?.waiting || []).length + (state.tasks || []).filter(task => task.status === "proposed").length;
  const decisions = (state.desk?.waiting || []).length;
  const done = (state.tasks || []).filter(task => task.status === "completed").length;
  const running = (state.tasks || []).filter(task => task.status === "running").length;
  const voiceState = state.muted ? "muted" : state.orb;
  const live = (state.desk?.notifications || []).slice(-3);
  const missing = state.integrations?.guide?.missing || [];
  const autonomy = state.status?.autonomy || {};
  const status = opsStatus();
  const recent = (state.messages || []).slice(-4);
  return el("section", { class: "command assistant stack" }, [
    el("div", { class: "phone-core" }, [
      el("canvas", { width: "280", height: "280", "aria-hidden": "true" }),
      el("button", { class: "orb talk hero-orb", type: "button", "data-state": voiceState, "aria-label": state.muted ? "Jarvis is muted" : "Talk to Jarvis", onclick: () => { if (state.muted) return; state.handsFree = true; state.voiceOn = true; unlockAudio(); state.error = ""; startListening({ fresh: true }); } }),
    ]),
    el("p", { class: "orb-caption muted" }, [orbCaption(voiceState)]),
    el("h1", { class: "greeting" }, [state.desk?.greeting || "Jarvis"]),
    el("p", { class: "headline" }, [state.desk?.choice || "Nothing new has been recorded."]),
    decisions ? el("button", { type: "button", class: "setup-nudge", onclick: () => { state.phoneTab = "Inbox"; render(); } }, [`Needs you · ${decisions}`]) : null,
    el("div", { class: "live-strip", "aria-live": "polite" }, [
      el("p", {}, [`Done ${done} · Running ${running} · Failed ${(state.tasks || []).filter(task => task.status === "failed" || task.status === "blocked").length} · Approvals ${waiting}`]),
      el("p", { class: "muted" }, [hostedLine(autonomy)]),
      el("p", { class: "muted" }, [autonomy.nextTickAt ? `Planned next run ${formatTime(autonomy.nextTickAt)}` : "No next run is recorded"]),
      ...(live.length ? live.map(item => el("p", {}, [item.message])) : [el("p", { class: "muted" }, [state.desk?.dayPlan?.slots?.join(" → ") || "Day plan pending"])]),
    ]),
    recent.length ? el("div", { class: "thread command-thread", "aria-live": "polite" }, recent.map(bubble)) : el("p", { class: "muted" }, ["Conversation history appears here."]),
    el("div", { class: "biz-rail" }, [
      button("Buxme", () => { state.phoneTab = "Businesses"; state.section = "Buxme"; render(); }),
      button("Vexora", () => { state.phoneTab = "Businesses"; state.section = "Agency"; render(); }),
      button("DriveNest", () => { state.phoneTab = "Businesses"; state.section = "DriveNest"; render(); }),
    ]),
    el("div", { class: "row command-actions" }, [
      button("Interrupt", interruptSpeech, "warn"),
      button(state.voiceOn ? "Voice on" : "Voice off", () => { state.voiceOn = !state.voiceOn; if (state.voiceOn) unlockAudio(); render(); }),
      button("Work now", () => maybeTick(true)),
    ]),
    missing.length ? el("button", { type: "button", class: "setup-nudge", onclick: () => { state.phoneTab = "Settings"; state.section = "Settings"; state.setupStep = 0; state.setupField = 0; render(); } }, [`Finish setup · ${missing.length} needed`]) : null,
  ]);
}
function renderPhoneComposer() {
  const box = el("input", { type: "text", "aria-label": "Message Jarvis", maxlength: "2000", placeholder: "Ask Jarvis", autocomplete: "off", enterkeyhint: "send" });
  const send = async () => {
    const text = box.value.trim();
    if (!text) return;
    box.value = "";
    unlockAudio();
    setOrb("thinking");
    try {
      const data = await api("/api/chat", { method: "POST", body: { text } });
      state.messages = data.messages;
      state.voiceOn = true;
      render();
      await speak(data.reply);
    } catch (error) {
      state.error = error.message;
      setOrb("idle");
      render();
    }
  };
  box.addEventListener("keydown", event => {
    if (event.key === "Enter") {
      event.preventDefault();
      send();
    }
  });
  return el("div", { class: "phone-composer compact" }, [
    box,
    el("button", { type: "button", class: "send-btn primary", "aria-label": "Send", onclick: send }, ["↑"]),
  ]);
}
function outcomeLine(task) {
  const detail = task.lastError || task.result?.text || task.result?.summary || task.result?.connectionError || "";
  const clipped = String(detail).replace(/\s+/g, " ").trim().slice(0, 180);
  return `${STATUS_LABEL[task.status] || task.status}: ${task.title}${clipped ? ` — ${clipped}` : ""}`;
}
function outcomeBlock(title, statuses, empty) {
  const rows = (state.tasks || []).filter(task => statuses.includes(task.status));
  const shown = rows.slice(-8).reverse();
  return [
    el("p", { class: "kicker" }, [`${title} · ${rows.length}`]),
    ...(shown.length ? shown.map(task => el("p", {}, [outcomeLine(task)])) : [el("p", { class: "muted" }, [empty])]),
    rows.length > shown.length ? el("p", { class: "muted" }, [`Latest ${shown.length} of ${rows.length}.`]) : null,
  ];
}
function renderActivity() {
  const retries = state.desk?.retries || [];
  const notices = state.desk?.notifications || [];
  const memory = state.desk?.memory || [];
  const groups = [
    ["Failures", ["failed", "blocked"], "No failed or blocked task is stored."],
    ["Decisions", ["rejected"], "No rejected decision is stored."],
    ["Completed", ["completed"], "No completed task is stored."],
    ["Open", ["proposed", "approved", "running"], "No open task is stored."],
  ];
  return el("section", { class: "panel activity" }, [
    el("h2", {}, ["Live activity"]),
    el("p", {}, [state.desk?.choice || "No current action is recorded."]),
    notices.length ? el("div", { class: "list live-feed" }, notices.slice().reverse().map(item => el("p", {}, [`${formatTime(item.at)} · ${item.message}`]))) : el("p", { class: "muted" }, ["No live notice yet."]),
    retries.length ? el("p", {}, [`Retry queued: ${retries.map(item => item.area).join(", ")}`]) : null,
    ...groups.flatMap(([title, statuses, empty]) => {
      const rows = (state.tasks || []).filter(task => statuses.includes(task.status));
      const shown = rows.slice(-8).reverse();
      return [
        el("h2", {}, [`${title} · ${rows.length}`]),
        shown.length ? el("div", { class: "list" }, shown.map(taskCard)) : el("p", { class: "muted" }, [empty]),
        rows.length > shown.length ? el("p", { class: "muted" }, [`Latest ${shown.length} of ${rows.length}.`]) : null,
      ];
    }),
    el("h2", {}, ["Memory"]),
    memory.length ? el("div", { class: "list" }, memory.slice().reverse().map(item => el("p", { class: "muted" }, [item.text]))) : el("p", { class: "muted" }, ["No memory note is stored yet."]),
    el("h2", {}, ["Recorded work"]),
    ...(state.logs || []).slice(-8).reverse().map(entry => el("p", {}, [`${formatTime(entry.at)} · ${entry.level && entry.level !== "info" ? `${entry.level} · ` : ""}${entry.message}`])),
  ]);
}
function renderPhoneBusinesses() {
  const ids = { Buxme: "buxme", Agency: "website-agency", DriveNest: "drivenest" };
  if (ids[state.section]) {
    return el("section", { class: "stack" }, [
      button("Back", () => { state.section = "Home"; render(); }),
      renderDesk(ids[state.section]),
    ]);
  }
  return el("section", { class: "list biz-grid" }, [
    ["Buxme", "Marketing drafts"],
    ["Agency", "Vexora research and demos"],
    ["DriveNest", "Product research"],
  ].map(([name, detail]) => el("button", {
    type: "button", class: `biz-card biz-${name.toLowerCase()}`, onclick: () => { state.section = name; render(); },
  }, [el("strong", {}, [name === "Agency" ? "Vexora Digital" : name]), el("p", { class: "muted" }, [detail])])));
}
function renderInbox() {
  const waiting = state.desk?.waiting || [];
  return el("section", { class: "panel" }, [
    el("h2", {}, ["Inbox"]),
    waiting.length ? el("div", { class: "list" }, waiting.map(item => el("article", { class: "item" }, [
      el("h3", {}, [item.title]),
      el("p", { class: "muted" }, ["Not sent"]),
      button("Open", () => { openDraft(item.id); state.phoneTab = "Businesses"; state.section = "Agency"; render(); }),
    ]))) : el("p", { class: "muted" }, ["No reply is waiting."]),
    ...(state.desk?.calls || []).slice(-4).map(call => el("p", {}, [call.note || call.status || "Call recorded"])),
  ]);
}
async function loadMarketingReview() {
  try { state.marketingReview = (await api("/api/marketing-review")).review; }
  catch (e) { state.error = e.message; }
  render();
}
function renderPhone() {
  if (state.phoneTab === "Marketing") return renderPanel();
  if (state.phoneTab === "Activity") return renderActivity();
  if (state.phoneTab === "Businesses") return renderPhoneBusinesses();
  if (state.phoneTab === "Inbox") return renderInbox();
  if (state.phoneTab === "Settings") return renderPanel();
  return renderCommand();
}
function desktopComposer() {
  const box = el("input", { type: "text", "aria-label": "Message Jarvis", maxlength: "2000", placeholder: "Command Jarvis", autocomplete: "off" });
  const send = async () => {
    const text = box.value.trim();
    if (!text) return;
    box.value = "";
    unlockAudio();
    setOrb("thinking");
    try {
      const data = await api("/api/chat", { method: "POST", body: { text } });
      state.messages = data.messages;
      state.voiceOn = true;
      render();
      await speak(data.reply);
    } catch (error) {
      state.error = error.message;
      setOrb("idle");
      render();
    }
  };
  box.addEventListener("keydown", event => {
    if (event.key === "Enter") { event.preventDefault(); send(); }
  });
  return el("div", { class: "composer" }, [
    box,
    el("div", { class: "dock-voice" }, [
      button("Talk", () => { if (state.muted) return; state.handsFree = true; state.voiceOn = true; unlockAudio(); startListening({ fresh: true }); }, "primary"),
      button("Interrupt", interruptSpeech, "warn"),
      button("Send", send),
    ]),
  ]);
}
function render() {
  state.clock = nowClock();
  if (!state.authenticated) { renderLogin(); return; }
  if (phoneMode()) {
    root.replaceChildren(el("div", { class: "shell phone" }, [
      el("header", { class: "phone-top" }, [
        el("div", {}, [el("p", { class: "kicker" }, ["Jarvis"]), el("p", { class: "conn", "data-on": opsStatus().on ? "yes" : "no" }, [opsStatus().text])]),
        el("div", { class: "phone-top-actions" }, [
          el("a", { href: base + "/trading", class: "phone-trading-link" }, ["Trading"]),
          exitButton(),
        ]),
      ]),
      el("main", { class: "content phone-feed" }, [
        state.error ? el("p", { class: "error notice-line", role: "alert" }, [state.error]) : null,
        state.notice ? el("p", { class: "muted notice-line" }, [state.notice]) : null,
        renderPhone(),
      ]),
      (state.phoneTab || "Command") === "Command" ? renderPhoneComposer() : null,
      el("nav", { class: "dock", "aria-label": "Jarvis sections" }, PHONE_TABS.map(tab => el("button", {
        type: "button",
        class: "dock-tab",
        "aria-current": (state.phoneTab || "Command") === tab ? "page" : null,
        onclick: async () => {
          state.phoneTab = tab;
          state.section = tab === "Settings" ? "Settings" : tab === "Marketing" ? "Marketing" : "Home";
          state.error = "";
          state.notice = "";
          render();
          if (tab === "Marketing") await loadMarketingReview();
        },
      }, [el("span", { class: "dock-icon", "aria-hidden": "true" }, [{ Command: "◎", Activity: "☰", Businesses: "◇", Inbox: "✉", Settings: "⚙" }[tab] || "•"]), el("span", {}, [tab === "Businesses" ? "Business" : tab])]))),
    ]));
    bindHologram(document.querySelector(".phone-core canvas"));
    const thread = document.querySelector(".thread");
    if (thread) thread.scrollTop = thread.scrollHeight;
    return;
  }
  const micSelect = el("select", {
    "aria-label": "Microphone",
    onchange: event => {
      state.micId = event.target.value;
      try { localStorage.setItem("jarvis-mic", state.micId); } catch { /* the choice still applies this session */ }
    },
  }, [el("option", { value: "" }, ["Default microphone"]), ...state.mics.map(mic => el("option", { value: mic.id, selected: mic.id === state.micId }, [mic.label]))]);
  const status = opsStatus();
  root.replaceChildren(el("div", { class: "os shell desktop" }, [
    el("aside", { class: "sidebar", "aria-label": "JARVIS navigation" }, [
      el("div", { class: "brand" }, [el("strong", {}, ["JARVIS AI Operations"]), el("span", {}, ["Command OS"])]),
      ...NAV.map(item => el("button", {
        type: "button",
        class: "nav-btn",
        "aria-current": state.section === item.id ? "page" : null,
        onclick: async () => {
          state.section = item.id;
          state.error = "";
          state.notice = "";
          render();
          if (item.id === "Marketing") { await loadMarketingReview(); return; }
          if (item.id === "Memory") {
            try { state.memoryRows = (await api("/api/memory")).memory || []; render(); }
            catch (error) { state.error = error.message; render(); }
            return;
          }
          if (item.id === "Trading") {
            try {
              state.trading = await api("/api/trading/state");
              render();
            } catch (error) {
              state.error = error.message;
              render();
            }
            return;
          }
        },
      }, [el("span", { class: "ico", "aria-hidden": "true" }, [item.icon]), item.label])),
    ]),
    el("div", { class: "stage" }, [
      el("header", { class: "topbar" }, [
        el("div", { class: "meta" }, [
          el("h1", {}, [state.desk?.greeting || "Good day, Christian"]),
          el("p", { class: "clock" }, [state.clock]),
          el("p", { class: "status-pill", "data-on": status.on ? "yes" : "no" }, [el("span", { class: "dot", "aria-hidden": "true" }), status.text]),
        ]),
        el("div", { class: "top-actions" }, [
          exitButton(),
          micSelect,
          button(state.muted ? "Unmute" : "Mute", () => { if (state.muted) { state.muted = false; setOrb("idle"); render(); } else muteNow(); }),
          button("Work now", () => maybeTick(true)),
        ]),
      ]),
      el("main", { class: "content" }, [
        state.error ? el("p", { class: "error notice-line", role: "alert" }, [state.error]) : null,
        state.notice ? el("p", { class: "muted notice-line" }, [state.notice]) : null,
        state.section === "Home" ? renderHome() : renderPanel(),
      ]),
      desktopComposer(),
    ]),
  ]));
  bindHologram(document.querySelector(".core canvas"));
  const thread = document.querySelector(".thread");
  if (thread) thread.scrollTop = thread.scrollHeight;
  const focused = state.focusDraft ? document.getElementById(`draft-${state.focusDraft}`) : null;
  const content = document.querySelector(".content");
  if (focused && content) content.scrollTop = focused.offsetTop - 12;
}
window.jarvisHandleTranscript = handleTranscript;
// Avoid continuously downloading the large persisted state while JARVIS is idle.
// Manual refresh and task actions still fetch immediately.
let dashboardPollInFlight = false;
setInterval(async () => {
  if (!state.authenticated || document.hidden || dashboardPollInFlight) return;
  dashboardPollInFlight = true;
  const active = document.activeElement;
  const typing = active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA");
  try {
    const [tasks, logs, status, services, desk] = await Promise.all([
      api("/api/tasks"), api("/api/logs"), api("/api/status"), api("/api/services"), api("/api/desk"),
    ]);
    let changed = JSON.stringify(tasks.tasks) !== JSON.stringify(state.tasks)
      || JSON.stringify(logs.logs) !== JSON.stringify(state.logs)
      || JSON.stringify(status.counts) !== JSON.stringify(state.status?.counts)
      || JSON.stringify(status.connection) !== JSON.stringify(state.status?.connection)
      || JSON.stringify(desk.waiting) !== JSON.stringify(state.desk?.waiting)
      || desk.choice !== state.desk?.choice
      || JSON.stringify(desk.report?.accomplished) !== JSON.stringify(state.desk?.report?.accomplished);
    state.desk = desk;
    state.tasks = tasks.tasks;
    state.logs = logs.logs;
    state.status = status;
    state.services = services.services;
    if (state.chatOpen || state.section === "Chat" || state.section === "Voice" || phoneMode()) {
      const chat = await api("/api/chat");
      if (JSON.stringify(chat.messages) !== JSON.stringify(state.messages)) {
        state.messages = chat.messages;
        changed = true;
      }
    }
    maybeTick(false);
    if (changed && !typing) render();
  } catch { /* keep the last saved state on screen */ }
  finally { dashboardPollInFlight = false; }
}, 60_000);
function bootStage(label) {
  state.setup = label;
  renderBooting();
}
function renderBooting() {
  const stages = [
    ["shell", "Shell"],
    ["session", "Session"],
    ["data", "Live data"],
    ["ready", "Ready"],
  ];
  root.replaceChildren(el("main", { class: "login" }, [el("section", { class: "card" }, [
    el("div", { class: "row" }, [exitButton()]),
    el("p", { class: "kicker" }, ["Jarvis"]),
    el("h1", {}, ["Starting"]),
    el("p", { class: "muted" }, ["Loading your command session. Close always returns to Buxme. Integrations are not required to open Jarvis."]),
    el("ul", { class: "setup-list" }, stages.map(([id, label]) => el("li", {
      "data-on": state.setup === id ? "current" : "",
    }, [`${label}${state.setup === id ? "…" : ""}`]))),
    state.error ? el("p", { class: "error", role: "alert" }, [state.error]) : null,
    el("div", { class: "row" }, [
      button("Retry", () => { state.error = ""; boot(); }, "primary"),
      exitButton(),
    ]),
  ])]));
}
async function refreshSafe() {
  const paths = [
    ["/api/chat", "chat"],
    ["/api/tasks", "tasks"],
    ["/api/logs", "logs"],
    ["/api/businesses", "businesses"],
    ["/api/services", "services"],
    ["/api/status", "status"],
    ["/api/settings", "settings"],
    ["/api/desk", "desk"],
    ["/api/integrations", "integrations"],
  ];
  const errors = [];
  await Promise.all(paths.map(async ([path, key]) => {
    try {
      const data = await api(path, { timeoutMs: 10000 });
      if (key === "chat") state.messages = data.messages || [];
      if (key === "tasks") state.tasks = data.tasks || [];
      if (key === "logs") state.logs = data.logs || [];
      if (key === "businesses") state.businesses = data.businesses || [];
      if (key === "services") state.services = data.services || null;
      if (key === "status") state.status = data;
      if (key === "settings") state.gates = data.gates || null;
      if (key === "desk") state.desk = data;
      if (key === "integrations") state.integrations = data;
    } catch (error) {
      errors.push(`${key}: ${error.message}`);
    }
  }));
  if (errors.length) state.error = `Some live data failed (${errors.length}). Jarvis is still open. ${errors.slice(0, 2).join(" · ")}`;
  return errors;
}
async function boot() {
  bootReady = false;
  bootStage("shell");
  try {
    bootStage("session");
    const data = await api("/api/session", { timeoutMs: 10000 });
    state.authenticated = data.authenticated === true;
    state.buxme = data.buxme === true;
    if (!state.authenticated) {
      state.error = data.error
        || (state.buxme ? "Sign in to Buxme with the admin account, then return here." : "Sign in to Jarvis to continue.");
      renderLogin();
      return;
    }
    bootStage("data");
    try {
      await refreshSafe();
    } catch (error) {
      state.error = error.message || "Jarvis could not load live data.";
    }
    bootStage("ready");
    bootReady = true;
    render();
    setTimeout(() => { maybeTick(false); }, 2500);
  } catch (error) {
    state.error = error.message || "Jarvis could not start.";
    if (state.buxme || /sign in|buxme|session|admin/i.test(state.error)) {
      state.buxme = true;
      renderLogin();
    } else renderBooting();
  }
}
boot();
