// Learn...Wow! Need a Laugh? — Funny Image
// Draws the silly cartoon that /api/laugh asked for, using Gemini, and hands it back to the page.
// It only draws with a one-time ticket from /api/laugh, so nobody can use it as a free picture maker.
// Nothing is saved.
//
// Environment variables:
//   GEMINI_API_KEY   required (your Google AI Studio key)
//   Optional: GEMINI_IMAGE_MODEL (default gemini-2.5-flash-image),
//             LAUGH_IMAGE_DAILY (default 300), ALLOWED_HOSTS

const IMAGE_MODEL = process.env.GEMINI_IMAGE_MODEL || "gemini-2.5-flash-image";
const IMAGE_DAILY = parseInt(process.env.LAUGH_IMAGE_DAILY || "300", 10);
const ALLOWED_HOSTS = (process.env.ALLOWED_HOSTS ||
  "nusparklearnwow.com,nusparkpublishing.com,nusparkmarketing.com")
  .split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
const R_URL = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const R_TOK = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;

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
function originAllowed(req) {
  const origin = req.headers.origin;
  if (!origin) return false;
  let host;
  try { host = new URL(origin).hostname.toLowerCase(); } catch { return false; }
  const selfHost = String(req.headers.host || "").split(":")[0].toLowerCase();
  if (host === selfHost) return true;
  return ALLOWED_HOSTS.some((h) => host === h || host.endsWith("." + h));
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  if (!originAllowed(req)) return res.status(403).json({ error: "Not allowed" });
  if (!process.env.GEMINI_API_KEY) return res.status(500).json({ error: "Funny pictures aren't set up yet." });

  const body = req.body || {};
  const ticket = String(body.ticket || "").replace(/[^a-z0-9]/gi, "").slice(0, 40);
  let prompt = "";
  if (R_URL && R_TOK) {
    if (!ticket) return res.status(400).json({ error: "No picture was requested." });
    prompt = String(await redis(["GET", `lwlaugh:ticket:${ticket}`]) || "");
    if (!prompt) return res.status(400).json({ error: "That picture request expired. Tap Funny Image again." });
    await redis(["DEL", `lwlaugh:ticket:${ticket}`]); // one use only
  } else {
    prompt = String(body.prompt || "").slice(0, 1500); // fallback when no Redis is connected
  }
  if (prompt.length < 5) return res.status(400).json({ error: "No picture description was given." });

  const day = new Date().toISOString().slice(0, 10);
  const gKey = `lwlaugh:img:${day}`;
  if (Number(await redis(["GET", gKey]) || 0) >= IMAGE_DAILY) {
    return res.status(429).json({ error: "We've drawn a lot of funny pictures today! Try a joke instead." });
  }

  try {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${IMAGE_MODEL}:generateContent`, {
      method: "POST",
      headers: { "x-goog-api-key": process.env.GEMINI_API_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt + "\n\nStyle: bright, cheerful cartoon illustration, square picture. Family-friendly. Absolutely no words, letters, numbers or signs in the picture. No real people, logos, brands or famous characters." }] }],
        generationConfig: { responseModalities: ["TEXT", "IMAGE"] },
      }),
    });
    const data = await r.json();
    if (!r.ok) {
      console.error("gemini error:", JSON.stringify(data).slice(0, 400));
      return res.status(502).json({ error: "The picture didn't come out this time. Please try again." });
    }
    const parts = data?.candidates?.[0]?.content?.parts || [];
    const img = parts.map((p) => p.inlineData || p.inline_data).find((d) => d && d.data);
    if (!img) return res.status(200).json({ declined: true, error: "The artist got the giggles and couldn't draw that one. Try again." });
    const n = await redis(["INCR", gKey]); if (n === 1) await redis(["EXPIRE", gKey, 90000]);
    return res.status(200).json({ type: img.mimeType || img.mime_type || "image/png", data: img.data });
  } catch (e) {
    console.error("image error:", e && e.message);
    return res.status(502).json({ error: "The picture didn't come out this time. Please try again." });
  }
}
