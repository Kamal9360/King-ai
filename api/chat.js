const FAST_MODELS = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3.8-flash", "gemini-4-hydrogen"];
const SMART_MODELS = ["gemini-4-hydrogen", "gemini-3.8-flash", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"];

function needsDeepBrain(text, hasMedia) {
  if (hasMedia || (text && text.length > 90)) return true;
  return /\b(code|bug|error|html|css|js|javascript|python|java|sql|solve|formula|calculate|prove|explain|compare|difference|plan|strategy|essay|write a)\b/i.test(text || "");
}

function needsLiveLookup(text) {
  if (!text || text.length < 5) return false;
  if (/^(hi|hello|hey|hii|thanks|ok|bye|make your previous)/i.test(text.trim())) return false;
  return /\b(who|when|where|cm|pm|chief minister|prime minister|president|capital|population|current|latest|today|yesterday|news|won|winner|score|auction|election|ipl|2026|2027|price|richest|captain|coach|ceo|minister|governor|weather)\b/i.test(text);
}

async function fetchLiveContext(query) {
  const searchQ = query
    .replace(/\b(who is|what is|who are|tell me|current|present|now|please)\b/gi, " ")
    .replace(/\bcm\b/gi, "Chief Minister")
    .replace(/\bpm\b/gi, "Prime Minister")
    .replace(/[^\w\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 90) || query.slice(0, 90);

  if (!searchQ) return { text: "", sources: [] };

  const wikiUrl = `https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(searchQ)}&gsrlimit=3&prop=extracts&exintro=1&explaintext=1&exsentences=4&format=json`;
  const newsUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(searchQ)}&hl=en-IN&gl=IN&ceid=IN:en`;

  const [wikiRes, newsRes] = await Promise.allSettled([
    fetch(wikiUrl, { headers: { "User-Agent": "KingAI/1.0 (https://vercel.app)" }, signal: AbortSignal.timeout(1800) }).then((r) => (r.ok ? r.json() : null)),
    fetch(newsUrl, { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(1800) }).then((r) => (r.ok ? r.text() : ""))
  ]);

  const notes = [];
  const sources = [];

  if (wikiRes.status === "fulfilled" && wikiRes.value?.query?.pages) {
    Object.values(wikiRes.value.query.pages).slice(0, 3).forEach((p) => {
      if (p.title && p.extract) {
        notes.push(`[Wikipedia: ${p.title}] ${p.extract.replace(/\s+/g, " ").trim()}`);
        sources.push({ title: `Wikipedia: ${p.title}`, url: `https://en.wikipedia.org/wiki/${encodeURIComponent(p.title.replace(/ /g, "_"))}` });
      }
    });
  }

  if (newsRes.status === "fulfilled" && typeof newsRes.value === "string") {
    const items = [...newsRes.value.matchAll(/<item>[\s\S]*?<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>[\s\S]*?<link>([\s\S]*?)<\/link>[\s\S]*?<pubDate>([\s\S]*?)<\/pubDate>/g)];
    items.slice(0, 3).forEach((m) => {
      const title = m[1].replace(/<[^>]+>/g, "").trim();
      const url = m[2].trim();
      const date = m[3].trim();
      if (title) {
        notes.push(`[News ${date}] ${title}`);
        if (url.startsWith("http")) sources.push({ title: title.slice(0, 48), url });
      }
    });
  }

  return { text: notes.join("\n"), sources: sources.slice(0, 4) };
}

async function callModel(model, apiKey, payload, timeoutMs) {
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(timeoutMs)
  });
  const data = await response.json();
  return { response, data };
}

module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return res.status(500).json({ error: "GEMINI_API_KEY is missing in Vercel Environment Variables." });

  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};
    const history = Array.isArray(body.history) ? body.history : [];
    const memory = typeof body.memory === "string" ? body.memory.trim().slice(0, 500) : "";

    const today = new Date().toLocaleDateString("en-IN", {
      weekday: "long", year: "numeric", month: "long", day: "numeric", timeZone: "Asia/Kolkata"
    });

    let contents = history.map((m) => {
      if (!m) return null;
      const parts = [];
      if (m.image && m.image.data && m.image.mimeType) {
        parts.push({ inlineData: { mimeType: String(m.image.mimeType), data: String(m.image.data) } });
      }
      if (typeof m.text === "string" && m.text.trim()) parts.push({ text: m.text.trim() });
      return parts.length ? { role: m.role === "model" ? "model" : "user", parts } : null;
    }).filter(Boolean);

    while (contents.length > 0 && contents[0].role === "model") contents.shift();
    if (contents.length === 0) return res.status(400).json({ error: "Message is empty." });

    const lastUserObj = [...history].reverse().find((m) => m && m.role === "user") || {};
    const lastUserMsg = lastUserObj.text || "";
    const hasMedia = Boolean(lastUserObj.image && lastUserObj.image.data);

    const isSmart = needsDeepBrain(lastUserMsg, hasMedia);
    const modelList = isSmart ? SMART_MODELS : FAST_MODELS;
    const thinkLevel = isSmart ? "LOW" : "MINIMAL";
    const timeoutMs = isSmart ? 7800 : 4500;

    const live = needsLiveLookup(lastUserMsg) ? await fetchLiveContext(lastUserMsg) : { text: "", sources: [] };

    const systemParts = [
      `You are King AI, a sharp, honest, and versatile AI assistant. Today's date in India is ${today}.`,
      "Automatically match the user's language and script (English, Hindi Devanagari, Hinglish, Tamil, Telugu, Marathi, Bengali, Gujarati, etc.).",
      "Organize complex answers cleanly with short headings, bullet points, bold highlights, and fenced code blocks. Write math formulas in clean plain text (never use LaTeX $ or \\frac).",
      "Be 100% honest: if you cannot verify live real-time data, say so clearly instead of guessing."
    ];
    if (memory) systemParts.push(`USER PROFILE / PREFERENCES TO REMEMBER: ${memory}`);
    if (live.text) systemParts.push("LIVE WEB FACTS (trust these over older memory for 2026 events/leaders):\n" + live.text);

    const systemText = systemParts.join(" ");
    let lastStatus = 503;
    let lastError = "Servers are temporarily busy. Please tap Retry in a few seconds.";

    for (const model of modelList) {
      try {
        let { response, data } = await callModel(model, apiKey, {
          systemInstruction: { parts: [{ text: systemText }] },
          contents,
          generationConfig: { thinkingConfig: { thinkingLevel: thinkLevel, includeThoughts: true } }
        }, timeoutMs);

        if (response.status === 400) {
          ({ response, data } = await callModel(model, apiKey, {
            systemInstruction: { parts: [{ text: systemText }] }, contents
          }, timeoutMs));
        }

        if (response.ok) {
          const parts = data?.candidates?.[0]?.content?.parts || [];
          const thought = parts.filter((p) => p.thought && p.text).map((p) => p.text).join("\n").trim();
          const reply = parts.filter((p) => !p.thought && p.text).map((p) => p.text).join("").trim() || "Sorry, I couldn't generate a response.";
          return res.status(200).json({ reply, thought, sources: live.sources });
        }

        lastStatus = response.status;
        lastError = data?.error?.message || lastError;
        if (![404, 429, 500, 502, 503, 504].includes(response.status)) break;
      } catch {
        lastError = "AI server timed out. Switching to backup...";
      }
    }

    const friendly = lastStatus === 503 || lastStatus === 429 ? "AI servers are busy right now. Please tap Retry in a few seconds." : lastError;
    return res.status(lastStatus).json({ error: friendly });
  } catch (err) {
    return res.status(500).json({ error: err.message || "Server error" });
  }
};
