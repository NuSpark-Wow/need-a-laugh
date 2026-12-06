// Learn...Wow! Need a Laugh? — laugh track sounds
// Five original laugh sounds made with ElevenLabs sound effects (not copied from any show).
// Each one is made only once: it's kept in Redis and on Vercel's network, so it costs
// a few credits the first time and nothing after that.
//
//   /api/laugh-track?n=0  small chuckle
//   /api/laugh-track?n=1  big audience laugh
//   /api/laugh-track?n=2  warm crowd giggle
//   /api/laugh-track?n=3  laugh and applause
//   /api/laugh-track?n=4  pun groan, then a chuckle
//
// Environment variables: ELEVENLABS_API_KEY (required), plus the Upstash keys (recommended)

const R_URL = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const R_TOK = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;

const SOUNDS = [
  { text: "Small studio audience chuckling warmly at a joke, light and friendly, no music, no speech", sec: 2.5 },
  { text: "Big studio audience bursting into hearty laughter then fading out, classic sitcom laugh track feel, no music, no speech", sec: 4 },
  { text: "Friendly crowd giggling and laughing together, warm and cheerful, no music, no speech", sec: 3 },
  { text: "Audience laughing then breaking into short enthusiastic applause, no music, no speech", sec: 4 },
  { text: "Audience playfully groaning 'ohhh' at a bad pun, then chuckling, no music, no words", sec: 3 },
];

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

export default async function handler(req, res) {
  if (req.method !== "GET") return res.status(405).end();
  const n = Math.max(0, Math.min(SOUNDS.length - 1, parseInt(req.query.n || "0", 10) || 0));
  const key = `lwlaugh:sfx:${n}`;
  let b64 = await redis(["GET", key]);
  if (!b64) {
    if (!process.env.ELEVENLABS_API_KEY) return res.status(500).json({ error: "ELEVENLABS_API_KEY is missing in Vercel." });
    // a short lock so two visitors at once don't both make it
    const locked = await redis(["SET", key + ":lock", "1", "NX", "EX", 60]);
    if (R_URL && locked === null) return res.status(503).setHeader("Retry-After", "5").end();
    try {
      const r = await fetch("https://api.elevenlabs.io/v1/sound-generation", {
        method: "POST",
        headers: { "xi-api-key": process.env.ELEVENLABS_API_KEY, "Content-Type": "application/json", Accept: "audio/mpeg" },
        body: JSON.stringify({ text: SOUNDS[n].text, duration_seconds: SOUNDS[n].sec, prompt_influence: 0.5 }),
      });
      if (!r.ok) { const detail = (await r.text()).slice(0, 300); console.error("sfx error:", r.status, detail); return res.status(502).json({ error: "ElevenLabs said no", code: r.status, detail }); }
      b64 = Buffer.from(await r.arrayBuffer()).toString("base64");
      await redis(["SET", key, b64]);
    } finally {
      await redis(["DEL", key + ":lock"]);
    }
  }
  res.setHeader("Content-Type", "audio/mpeg");
  res.setHeader("Cache-Control", "public, max-age=86400, s-maxage=31536000, immutable");
  return res.status(200).send(Buffer.from(b64, "base64"));
}
