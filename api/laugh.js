// Learn...Wow! Need a Laugh? — the joke maker
// Vercel serverless function. No packages needed.
//
// The visitor picks Pun, Riddle, Joke or Funny Image (and can add a topic by voice or typing).
// Claude writes one clean laugh. For Funny Image it also
// writes a picture prompt and hands back a one-time ticket the page uses with /api/image.
//
// Environment variables (Vercel > Project > Settings > Environment Variables):
//   ANTHROPIC_API_KEY        required
//   UPSTASH_REDIS_REST_URL   recommended (or KV_REST_API_URL)   — limits
//   UPSTASH_REDIS_REST_TOKEN recommended (or KV_REST_API_TOKEN)
//   Optional: MODEL, LAUGHS_PER_HOUR (default 3), LAUGH_DAILY_GLOBAL (default 1500), ALLOWED_HOSTS

const MODEL = process.env.MODEL || "claude-sonnet-5-5";
const LAUGHS_PER_HOUR = parseInt(process.env.LAUGHS_PER_HOUR || "3", 10);
const LAUGH_DAILY_GLOBAL = parseInt(process.env.LAUGH_DAILY_GLOBAL || "1500", 10);
const ALLOWED_HOSTS = (process.env.ALLOWED_HOSTS ||
  "nusparklearnwow.com,nusparkpublishing.com,nusparkmarketing.com")
  .split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
const R_URL = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const R_TOK = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;

const KINDS = ["pun", "riddle", "joke", "image"];

// Mix-it-up lists: every laugh gets a random topic (when blank), a random angle and a random spark word,
// and the last 40 laughs told site-wide are sent as "don't repeat", so visitors don't keep seeing the same one.
const TOPICS = ["pets","dogs","cats","goldfish","hamsters","the weather","snow days","rainy days","summer vacation","the beach","camping","school","homework","the school bus","lunchboxes","teachers","libraries","cooking","baking","pizza","pancakes","sandwiches","vegetables","fruit","ice cream","breakfast cereal","leftovers","grocery shopping","phones","video calls","computers","robots","the internet","TV remotes","Mondays","Fridays","weekends","birthdays","holidays","socks","shoes","laundry","hats","coffee","tea","the dentist","haircuts","sleep","alarm clocks","traffic","cars","bicycles","trains","airplanes","elevators","the zoo","farm animals","bugs","birds","the ocean","space","the moon","planets","dinosaurs","gardening","houseplants","sports","baseball","soccer","basketball","bowling","golf","music","pianos","drums","art class","math","spelling","history","science class","magic tricks","the mail","money","banks","the library","museums","board games","puzzles","clocks","calendars","umbrellas","trees","mountains","rivers","fishing","pirates","knights and castles","superheroes (made up)","ghosts (friendly)","detectives","doctors' checkups","fire trucks","construction","the post office","road trips","hotels","restaurants","waiters","chefs","the gym","yoga","running late","grandparents","siblings","neighbors","office life","meetings","printers","passwords","emails","spreadsheets","the moon landing","inventors","electricity","light bulbs","magnets","volcanoes","weather forecasts","seasons","fall leaves","winter coats","spring cleaning"];
const ANGLES = {
  pun: ["a play on a word that sounds like another word","a double meaning","a food pun","an animal pun","a job or workplace pun","a science pun","a pun told as a short headline","a pun about a common saying, slightly twisted"],
  riddle: ["an everyday object","an animal","something in nature","something in the kitchen","a place","a word or letter riddle","something in space or the sky","a body of water or weather","a riddle with a sneaky twist on the wording","a 'what gets bigger the more you take away' style logic riddle (a NEW one)","something in school","a tool or machine"],
  joke: ["a knock-knock joke","a 'why did the...' joke","a 'what do you call...' joke","a short two-line story with a twist","a silly 'what's the difference between' joke","an animal doing a human job","a misunderstanding between two objects","a joke about an everyday frustration"],
  image: ["animals doing human jobs","objects with feelings","a tiny mix-up with big consequences","an unexpected size difference","food in a silly situation","a pet outsmarting its owner","a sport played by unlikely players","weather causing silly trouble"],
};
const SPARKS = ["banana","umbrella","penguin","toaster","snail","rocket","pickle","kangaroo","balloon","octopus","waffle","cactus","giraffe","sandcastle","spaghetti","owl","trampoline","jellybean","lighthouse","broccoli","zipper","flamingo","teapot","hedgehog","marshmallow","skateboard","walrus","popcorn","raccoon","yo-yo","noodle","tornado","bubble","llama","crayon","sloth","pretzel","submarine","ladybug","mitten"];
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const FAMOUS = "Avoid the famous old standards (for example the clock with hands and a face, 'what has keys but can't open locks', 'what gets wetter as it dries', the chicken crossing the road, 'what has an eye but can't see'). Write something people haven't heard a hundred times.";

const RULES = `You write quick, clean laughs for "Need a Laugh?", a small widget on the Learn...Wow! learning site. Visitors of all ages (kids, parents, grandparents) tap Pun, Riddle, Joke or Funny Image, sometimes with a topic.

THE LAUGH
- One laugh only, short enough to read in a few seconds.
- Clean and family-friendly. Warm and silly, never mean or sarcastic. Laugh with people, never at them.
- Never joke about: race, religion, nationality, gender, sexuality, disability, body size or looks, age as an insult, politics or politicians, real living people, tragedies, illness, death, violence, drugs, alcohol or anything gross-out. No stereotypes of any group.
- Use the topic if they gave one. If it's blank, pick a fun everyday topic anyone in the country would get (pets, weather, school, cooking, phones, Mondays, socks, coffee). No local or regional-only references.
- Be original. Don't just repeat the most famous joke on the topic. Never repeat anything in the ALREADY TOLD list.
- If a REASON is given (they tapped "Meh"), fix that problem: "too corny" means smarter, "didn't get it" means simpler, "heard it" means fresher, "not my style" means a different angle.
- People type fast and voice typing makes mistakes. Silently read past typos.

BY TYPE
- pun: one line of wordplay. Put it in "text". Leave "reveal" empty.
- riddle: the question in "text", the answer in "reveal". It must be fair and guessable, with one clear answer.
- joke: the setup in "text", the punchline in "reveal".
- image: a one-line funny caption in "text" and a picture prompt in "image_prompt". The prompt describes a silly, cheerful cartoon scene (bright colors, expressive animals or objects, clear visual gag) with no words, letters or signs in the picture, no real people, no brands or famous characters.

SPECIAL CASES
- If the topic shows someone is hurting or in danger (thoughts of suicide or self-harm, abuse, a recent death, a scary diagnosis, "I can't go on"), do NOT joke. Use kind "care": in "text" write two or three gentle, caring sentences, and mention that in the US they can call or text 988 any time to talk to someone. Leave everything else empty.
- If the topic is rude, hateful, sexual or about a real person, use kind "redirect": in "text" write one playful line steering away, then give a clean laugh of the type they asked for in "reveal" (for image, put the caption in "reveal" and fill "image_prompt").

Reply with ONLY a JSON object, no other words:
{"kind":"pun|riddle|joke|image|care|redirect","text":"","reveal":"","image_prompt":""}`;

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
function clean(s, max) { return String(s || "").replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim().slice(0, max); }

async function askClaude(content) {
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": process.env.ANTHROPIC_API_KEY,
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 700,
      temperature: 1,
      system: [{ type: "text", text: RULES, cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content }],
    }),
  });
  const data = await r.json();
  if (!r.ok) throw new Error(data?.error?.message || `API error ${r.status}`);
  return (data.content || []).filter((b) => b.type === "text").map((b) => b.text).join("");
}
function parse(text) {
  const m = String(text).match(/\{[\s\S]*\}/);
  if (!m) return null;
  try { return JSON.parse(m[0]); } catch { return null; }
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  if (!originAllowed(req)) return res.status(403).json({ error: "Not allowed" });
  if (!process.env.ANTHROPIC_API_KEY) return res.status(500).json({ error: "Need a Laugh? isn't set up yet." });

  const body = req.body || {};
  const kind = KINDS.includes(body.kind) ? body.kind : "joke";
  const topic = clean(body.topic, 200);
  const reason = clean(body.reason, 60);
  const told = (Array.isArray(body.told) ? body.told : []).slice(-6).map((t) => clean(t, 200)).filter(Boolean);

  // limits: a few laughs per person per hour, plus a daily total for the whole site
  const ip = clientIp(req);
  const hour = new Date().toISOString().slice(0, 13);
  const day = hour.slice(0, 10);
  const ipKey = `lwlaugh:ip:${ip}:${hour}`;
  const gKey = `lwlaugh:global:${day}`;
  const used = Number(await redis(["GET", ipKey]) || 0);
  if (used >= LAUGHS_PER_HOUR) return res.status(429).json({ limit: true, left: 0, error: "That's your three!" });
  if (Number(await redis(["GET", gKey]) || 0) >= LAUGH_DAILY_GLOBAL) {
    return res.status(429).json({ error: "We've told a lot of jokes today! Please come back tomorrow." });
  }

  // site-wide recent laughs of this type (so different visitors don't get the same one)
  const recentKey = `lwlaugh:recent:${kind}`;
  const recent = ((await redis(["LRANGE", recentKey, 0, 39])) || []).map((t) => clean(t, 200)).filter(Boolean);
  const allTold = [...new Set([...told, ...recent])].slice(0, 46);

  let ask = `TYPE: ${kind}\nTOPIC: ${topic || pick(TOPICS) + " (picked at random for you)"}`;
  ask += `\nANGLE: ${pick(ANGLES[kind])}`;
  ask += `\nSPARK WORD (work it in only if it helps, otherwise ignore it): ${pick(SPARKS)}`;
  ask += `\n${FAMOUS}`;
  if (reason) ask += `\nREASON: ${reason}`;
  if (allTold.length) ask += `\nALREADY TOLD (never repeat these or reuse their answers):\n- ${allTold.join("\n- ")}`;

  try {
    let j = null;
    for (let attempt = 0; attempt < 2 && !j; attempt++) {
      try { j = parse(await askClaude([{ type: "text", text: ask }])); }
      catch (err) { if (attempt === 1) throw err; }
    }
    if (!j || !clean(j.text, 10)) return res.status(502).json({ error: "The joke got stage fright. Please try again." });

    const outKind = ["pun", "riddle", "joke", "image", "care", "redirect"].includes(j.kind) ? j.kind : kind;
    const out = {
      kind: outKind,
      asked: kind,
      text: clean(j.text, 600),
      reveal: clean(j.reveal, 400),
      ticket: null,
    };

    if (outKind !== "care" && outKind !== "redirect") {
      await redis(["LPUSH", recentKey, clean(out.text + (out.reveal ? " / " + out.reveal : ""), 200)]);
      await redis(["LTRIM", recentKey, 0, 39]);
    }

    if (outKind !== "care") {
      // count it (care messages never count)
      const n = await redis(["INCR", ipKey]); if (n === 1) await redis(["EXPIRE", ipKey, 3700]);
      const g = await redis(["INCR", gKey]); if (g === 1) await redis(["EXPIRE", gKey, 90000]);
      out.left = Math.max(0, LAUGHS_PER_HOUR - (Number(n) || used + 1));
    }

    // Funny Image: a one-time ticket so /api/image only draws pictures this function asked for
    const prompt = clean(j.image_prompt, 1500);
    if (kind === "image" && prompt && outKind !== "care") {
      const ticket = Math.random().toString(36).slice(2) + Date.now().toString(36);
      await redis(["SET", `lwlaugh:ticket:${ticket}`, prompt, "EX", 600]);
      out.ticket = ticket;
      if (!R_URL) out.prompt = prompt; // no Redis connected: pass the prompt along instead
    }
    return res.status(200).json(out);
  } catch (e) {
    console.error("laugh error:", e && e.message);
    return res.status(502).json({ error: "The joke got stage fright. Please try again." });
  }
}
