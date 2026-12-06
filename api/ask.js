// Learn...Wow! Need a Laugh? — "Learn to Be Funny" question box
// Answers a question about being funny (a speech opener, breaking the ice, telling a joke well).
//
// Environment variables:
//   ANTHROPIC_API_KEY  required, plus the Upstash keys (recommended)
//   Optional: MODEL, ASK_PER_HOUR (default 3), ASK_DAILY_GLOBAL (default 800), ALLOWED_HOSTS

const MODEL = process.env.MODEL || "claude-sonnet-5-5";
const ASK_PER_HOUR = parseInt(process.env.ASK_PER_HOUR || "3", 10);
const ASK_DAILY_GLOBAL = parseInt(process.env.ASK_DAILY_GLOBAL || "800", 10);
const ALLOWED_HOSTS = (process.env.ALLOWED_HOSTS ||
  "nusparklearnwow.com,nusparkpublishing.com,nusparkmarketing.com")
  .split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
const R_URL = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const R_TOK = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;

const RULES = `You are the "Learn to Be Funny" coach inside the Need a Laugh? widget on the Learn...Wow! learning site. People of all ages ask how to be funnier: opening a speech or toast, breaking the ice, telling a joke well, being funny at work or school, recovering when a joke flops, writing a funny card.

HOW TO ANSWER
- Short and practical: one opening sentence, then 3 to 5 tips as a list, each one or two sentences. Under 170 words total.
- Plain English. Put the key word of each tip in <strong>. If you use a comedy term (callback, timing, rule of three, deadpan), explain it in plain words.
- Give one quick, clean example line they could actually use when it helps.
- Clean and kind always. Humor that laughs with people, never at them. Never suggest jokes about race, religion, gender, sexuality, disability, looks, politics or real people.
- If the question isn't about being funny, gently say this box is for learning to be funny and give one fun tip anyway.
- If the question shows someone is hurting or in danger (self-harm, abuse, "I can't go on"), don't coach. Write two or three caring sentences and mention that in the US they can call or text 988 any time.
- People type fast and voice typing makes mistakes. Silently read past typos.

Write clean HTML using only: p, ul, li, strong, em. No headings, no links, no other tags.`;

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
const OK_TAGS = new Set(["p", "ul", "ol", "li", "strong", "em", "b", "i", "br"]);
function safeHtml(s) {
  return String(s || "")
    .replace(/```(?:html)?/gi, "")
    .replace(/<(script|style|iframe|object|embed)[\s\S]*?<\/\1>/gi, "")
    .replace(/<\/?([a-z0-9]+)(\s[^>]*)?>/gi, (tag, name) => {
      name = name.toLowerCase();
      if (!OK_TAGS.has(name)) return "";
      return tag.startsWith("</") ? `</${name}>` : `<${name}>`;
    })
    .trim();
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  if (!originAllowed(req)) return res.status(403).json({ error: "Not allowed" });
  if (!process.env.ANTHROPIC_API_KEY) return res.status(500).json({ error: "The question box isn't set up yet." });

  const question = String((req.body || {}).question || "").replace(/\s+/g, " ").trim().slice(0, 500);
  if (question.length < 3) return res.status(400).json({ error: "Type or say your question first." });

  const ip = clientIp(req);
  const hour = new Date().toISOString().slice(0, 13);
  const ipKey = `lwlaugh:ask:${ip}:${hour}`;
  const gKey = `lwlaugh:askglobal:${hour.slice(0, 10)}`;
  if (Number(await redis(["GET", ipKey]) || 0) >= ASK_PER_HOUR) return res.status(429).json({ error: "That's three questions for now. Come back in a bit!" });
  if (Number(await redis(["GET", gKey]) || 0) >= ASK_DAILY_GLOBAL) return res.status(429).json({ error: "The coach is taking a break. Please come back tomorrow." });

  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": process.env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({
        model: MODEL,
        max_tokens: 700,
        system: [{ type: "text", text: RULES, cache_control: { type: "ephemeral" } }],
        messages: [{ role: "user", content: question }],
      }),
    });
    const data = await r.json();
    if (!r.ok) throw new Error(data?.error?.message || `API error ${r.status}`);
    const html = safeHtml((data.content || []).filter((b) => b.type === "text").map((b) => b.text).join(""));
    if (!html) return res.status(502).json({ error: "The coach lost the punchline. Please try again." });
    const n = await redis(["INCR", ipKey]); if (n === 1) await redis(["EXPIRE", ipKey, 3700]);
    const g = await redis(["INCR", gKey]); if (g === 1) await redis(["EXPIRE", gKey, 90000]);
    return res.status(200).json({ html });
  } catch (e) {
    console.error("ask error:", e && e.message);
    return res.status(502).json({ error: "The coach lost the punchline. Please try again." });
  }
}
