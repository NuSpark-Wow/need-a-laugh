// Learn...Wow! Need a Laugh? — read it out loud
// Reads the laugh in a random voice from Paul's ElevenLabs account.
// Cloned voices (Paul's own voice and any other clone) are never used.
// The voice list is read from the account itself, so new voices join the rotation on their own.
//
// Environment variables:
//   ELEVENLABS_API_KEY   required
//   Optional: TTS_MODEL (default eleven_flash_v2_5), EXCLUDE_VOICES (comma-separated voice IDs),
//             VOICE_PER_HOUR (default 10), VOICE_DAILY_GLOBAL (default 2000), ALLOWED_HOSTS

const TTS_MODEL = process.env.TTS_MODEL || "eleven_flash_v2_5";
const EXCLUDE = (process.env.EXCLUDE_VOICES || "").split(",").map((s) => s.trim()).filter(Boolean);
const VOICE_PER_HOUR = parseInt(process.env.VOICE_PER_HOUR || "10", 10);
const VOICE_DAILY_GLOBAL = parseInt(process.env.VOICE_DAILY_GLOBAL || "2000", 10);
const ALLOWED_HOSTS = (process.env.ALLOWED_HOSTS ||
  "nusparklearnwow.com,nusparkpublishing.com,nusparkmarketing.com")
  .split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
const R_URL = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const R_TOK = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;

let memVoices = null, memAt = 0;

async function redis(cmd) {
  if (!R_URL || !R_TOK) return null;
  try {
    const r = await fetch(R_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${R_TOK}`, "Content-Type": "application/json" },
      body: JSON.stringify(cmd),
    });
    const j = await r.json();
    return j.result ?? null;
  } catch { return null; }
}
function clientIp(req) {
  const xf = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  return xf || req.headers["x-real-ip"] || "unknown";
}
function originAllowed(req) {
  const origin = req.headers.origin;
  if (!origin) return false;
  let host;
  try { host = new URL(origin).hostname.toLowerCase(); } catch { return false; }
  const selfHost = String(req.headers.host || "").split(":")[0].toLowerCase();
  if (host === selfHost) return true;
  return ALLOWED_HOSTS.some((h) => host === h || host.endsWith("." + h));
}

// Every English voice in the account except clones. Kept for 6 hours.
async function voiceList() {
  if (memVoices && Date.now() - memAt < 6 * 3600 * 1000) return memVoices;
  const cached = await redis(["GET", "lwlaugh:voices"]);
  if (cached) { try { memVoices = JSON.parse(cached); memAt = Date.now(); return memVoices; } catch {} }
  const r = await fetch("https://api.elevenlabs.io/v1/voices", { headers: { "xi-api-key": process.env.ELEVENLABS_API_KEY } });
  const data = await r.json();
  if (!r.ok) { const e = new Error("voice list"); e.code = r.status; e.detail = JSON.stringify(data).slice(0, 200); throw e; }
  const list = (data.voices || [])
    .filter((v) => v.category !== "cloned")
    .filter((v) => !EXCLUDE.includes(v.voice_id))
    .filter((v) => { const lang = (v.labels && v.labels.language) || "en"; return lang === "en"; })
    .map((v) => ({ id: v.voice_id, name: String(v.name || "").split(" - ")[0].trim() }));
  if (!list.length) throw new Error("no voices");
  memVoices = list; memAt = Date.now();
  await redis(["SET", "lwlaugh:voices", JSON.stringify(list), "EX", 21600]);
  return list;
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  if (!originAllowed(req)) return res.status(403).json({ error: "Not allowed" });
  if (!process.env.ELEVENLABS_API_KEY) return res.status(500).json({ error: "Read-aloud isn't set up yet." });

  const body = req.body || {};
  const text = String(body.text || "").replace(/\s+/g, " ").trim().slice(0, 500);
  if (text.length < 2) return res.status(400).json({ error: "Nothing to read." });
  const keep = String(body.voice || "");   // same voice (riddle answer after the question)
  const avoid = String(body.last || "");   // never the same voice twice in a row

  const ip = clientIp(req);
  const hour = new Date().toISOString().slice(0, 13);
  const ipKey = `lwlaugh:vip:${ip}:${hour}`;
  const gKey = `lwlaugh:vglobal:${hour.slice(0, 10)}`;
  if (Number(await redis(["GET", ipKey]) || 0) >= VOICE_PER_HOUR) return res.status(429).json({ error: "The voices need a break. Try again later." });
  if (Number(await redis(["GET", gKey]) || 0) >= VOICE_DAILY_GLOBAL) return res.status(429).json({ error: "The voices need a break. Try again tomorrow." });

  try {
    const list = await voiceList();
    let v = keep && list.find((x) => x.id === keep);
    if (!v) {
      const pool = list.length > 1 ? list.filter((x) => x.id !== avoid) : list;
      v = pool[Math.floor(Math.random() * pool.length)];
    }
    const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${v.id}?output_format=mp3_44100_64`, {
      method: "POST",
      headers: { "xi-api-key": process.env.ELEVENLABS_API_KEY, "Content-Type": "application/json", Accept: "audio/mpeg" },
      body: JSON.stringify({ text, model_id: TTS_MODEL, voice_settings: { stability: 0.35, similarity_boost: 0.75, style: 0.45 } }),
    });
    if (!r.ok) {
      const detail = (await r.text()).slice(0, 300);
      console.error("tts error:", r.status, detail);
      return res.status(502).json({ error: "The voice got the giggles. Please try again.", code: "tts-" + r.status, detail });
    }
    const buf = Buffer.from(await r.arrayBuffer());
    const n = await redis(["INCR", ipKey]); if (n === 1) await redis(["EXPIRE", ipKey, 3700]);
    const g = await redis(["INCR", gKey]); if (g === 1) await redis(["EXPIRE", gKey, 90000]);
    return res.status(200).json({ voice: v.id, name: v.name, audio: buf.toString("base64") });
  } catch (e) {
    console.error("voice error:", e && e.message, e && e.detail);
    return res.status(502).json({ error: "The voice got the giggles. Please try again.", code: (e && e.code) ? "voices-" + e.code : "voice", detail: (e && (e.detail || e.message)) || "" });
  }
}
