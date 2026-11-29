// Intruder voices using the device's built-in speech voices (natural recorded-quality voices on
// phones), tuned per character. Intensity of a line (shouting vs. muttering) changes volume and pace.
const synth = typeof window !== 'undefined' ? window.speechSynthesis : null;
let voices = [];
let volume = 0.7;
let unlocked = false;
let busyUntil = 0;
let current = null;

function loadVoices() {
  if (!synth) return;
  voices = synth.getVoices().filter((v) => /^en/i.test(v.lang));
}
if (synth) {
  loadVoices();
  synth.onvoiceschanged = loadVoices;
}

const FEMALE = /female|woman|samantha|victoria|karen|zira|fiona|moira|tessa|serena|susan|kate|allison|ava|nicky|martha|libby|sonia|aria|jenny|emma|amy|catherine|google uk english female|google us english/i;
const MALE = /\bmale|man\b|daniel|alex|fred|david|mark|arthur|aaron|oliver|thomas|gordon|rishi|ryan|guy|george|james|google uk english male|tom\b|lee\b|eddy|reed/i;

function pickVoice(gender, seed) {
  if (!voices.length) loadVoices();
  if (!voices.length) return null;
  let pool = voices.filter((v) => (gender === 'f' ? FEMALE.test(v.name) && !/\bmale\b/i.test(v.name) : MALE.test(v.name) && !FEMALE.test(v.name)));
  if (!pool.length) pool = voices;
  // prefer good local voices over network ones
  const local = pool.filter((v) => v.localService);
  if (local.length) pool = local;
  return pool[Math.abs(seed) % pool.length];
}

/** Voice profile for each intruder type. */
const PROFILE = {
  grandpa: { gender: 'm', pitch: 0.75, rate: 0.92 },
  grandma: { gender: 'f', pitch: 1.25, rate: 0.82 },
  hider: { gender: 'm', pitch: 0.1, rate: 0.72 },
  squatter: { gender: 'm', pitch: 1.0, rate: 1.08 },
};

function hash(str) {
  let h = 0;
  for (const c of String(str)) h = (h * 31 + c.charCodeAt(0)) | 0;
  return h;
}

/** Must be called once from a tap so mobile browsers allow speech. */
export function unlockVoice() {
  if (!synth || unlocked) return;
  unlocked = true;
  try {
    const u = new SpeechSynthesisUtterance(' ');
    u.volume = 0;
    synth.speak(u);
  } catch { /* ignore */ }
}
export function setVoiceVolume(v) { volume = v; }

/**
 * Speak a line. type: intruder type, id: intruder id (picks a consistent voice),
 * dist: distance to the listener (meters), female: for squatters with a female body.
 */
export function speak(type, id, text, dist = 0, female = false) {
  if (!synth || volume <= 0.01) return;
  // stage directions like *mumbles* aren't spoken
  let line = String(text).replace(/\*[^*]*\*/g, '').trim();
  if (!line || /^[.!?…\s]+$/.test(line)) return;
  const att = Math.max(0, 1 - dist / 18);
  if (att <= 0.05) return;
  const prof = { ...(PROFILE[type] || PROFILE.squatter) };
  if (type === 'squatter' && female) { prof.gender = 'f'; prof.pitch = 1.1; }
  // intensity: shouting (caps / exclamation) is louder and quicker, trailing off ("...") is quiet and slow
  const letters = line.replace(/[^a-z]/gi, '');
  const caps = letters.length ? letters.replace(/[^A-Z]/g, '').length / letters.length : 0;
  const bangs = (line.match(/!/g) || []).length;
  let intensity = 0.55 + Math.min(0.45, bangs * 0.15 + (caps > 0.6 ? 0.3 : 0));
  if (/\.\.\.|…/.test(line)) intensity -= 0.25;
  if (/\?$/.test(line)) intensity -= 0.05;
  intensity = Math.max(0.25, Math.min(1, intensity));
  line = caps > 0.6 ? line.toLowerCase() : line; // TTS spells out ALL CAPS words otherwise
  const now = performance.now();
  // one voice at a time: a closer or louder line may interrupt a quieter one
  if (synth.speaking && now < busyUntil) {
    if (!current || att * intensity <= current.weight + 0.1) return;
    synth.cancel();
  }
  try {
    const u = new SpeechSynthesisUtterance(line);
    const v = pickVoice(prof.gender, hash(id));
    if (v) u.voice = v;
    const sway = ((hash(id) % 11) - 5) * 0.02; // each intruder sounds a little different
    u.pitch = Math.max(0, Math.min(2, prof.pitch + sway));
    u.rate = Math.max(0.5, Math.min(1.6, prof.rate * (0.85 + intensity * 0.3)));
    u.volume = Math.max(0, Math.min(1, volume * att * (0.35 + intensity * 0.65)));
    current = { weight: att * intensity };
    busyUntil = now + 600 + line.length * 70 / u.rate;
    u.onend = () => { current = null; };
    synth.speak(u);
  } catch { /* speech not available */ }
}

export function stopVoices() {
  if (synth) { try { synth.cancel(); } catch { /* ignore */ } }
  current = null;
}
