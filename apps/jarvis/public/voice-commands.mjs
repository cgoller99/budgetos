export function normalizeSpeech(text) {
  return String(text ?? "").toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
}

export function isEcho(heard, spoken) {
  const said = normalizeSpeech(heard);
  const played = normalizeSpeech(spoken);
  if (!said || !played || said.length < 8) return false;
  return said === played || played.includes(said) || said.includes(played);
}

const UNFINISHED = /\b(and|but|because|so|or|if|when|um|uh|like|the|a|to)\s*$/i;

/** True while the owner is likely still thinking. A long pause always releases the turn. */
export function holdForThought(transcript, quietMs) {
  const text = String(transcript ?? "").trim();
  const quiet = Number(quietMs) || 0;
  if (!text) return true;
  if (quiet >= 2200) return false;
  if (UNFINISHED.test(text) && quiet < 1600) return true;
  const words = text.split(/\s+/).filter(Boolean).length;
  if (!/[.!?]$/.test(text) && words < 3 && quiet < 1200) return true;
  return quiet < 700;
}

/** True when the microphone heard the owner, not the speaker playing Jarvis back. */
export function bargeIn(heard, spoken) {
  const said = normalizeSpeech(heard);
  if (said.length < 12) return false;
  return !isEcho(heard, spoken);
}

export function commandFromSpeech(text) {
  const clean = normalizeSpeech(text).replace(/^jarvis\s+/, "");
  if (!clean) return { type: "ignore", text: "" };
  if (/^(open|show) (that|the) draft$/.test(clean)) return { type: "open-draft", text: clean };
  if (/^(open|show) (that|the) preview$/.test(clean)) return { type: "open-preview", text: clean };
  return { type: "ask", text: clean };
}

/** Wait longer for incomplete thoughts and never treat interim input as a final turn. */
export function voicePauseMs(transcript, final = false) {
  const text = String(transcript ?? "").trim();
  if (!text) return 0;
  if (UNFINISHED.test(text)) return final ? 2200 : 2600;
  return final ? 1250 : 1850;
}

/** Validate and prefer a British device voice, avoiding a Female/Male substring match. */
export function deviceVoice(voices = []) {
  const british = voices.filter(v => /^en[-_]GB$/i.test(v.lang || "") || /\b(?:British|UK English)\b/i.test(v.name || ""));
  const preferred = british.find(v => /\b(?:male|daniel|george|oliver|thomas|arthur)\b/i.test(v.name || "") && !/\b(?:female|woman)\b/i.test(v.name || ""));
  return preferred || british[0] || voices.find(v => v.default && /^en\b/i.test(v.lang || "")) ||
    voices.find(v => /^en\b/i.test(v.lang || "")) || null;
}

/** Deliver at most one line for a recognition session. Revised fragments reset the timer. */
export function createTurnGate(deliver, { setTimer = setTimeout, clearTimer = clearTimeout, finalOnly = false } = {}) {
  let timer, closed = false, previous = "";
  return {
    hear(line, final = false) {
      const text = String(line ?? "").trim();
      const key = JSON.stringify([text,final]);
      if (closed || !text || key === previous) return;
      previous = key;
      clearTimer(timer);
      if (finalOnly && !final) return;
      const revision = key;
      timer = setTimer(() => { if (!closed && previous === revision) { closed = true; deliver(text); } }, voicePauseMs(text,final));
    },
    cancel() { closed = true; clearTimer(timer); },
  };
}
