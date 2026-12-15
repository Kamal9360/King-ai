const MODES = {
  general: "You are King AI, a smart, helpful, and friendly AI assistant. Give clear, well-structured answers.",
  tutor: "You are King AI in Study Tutor mode. Explain topics step-by-step in simple language with easy examples.",
  coder: "You are King AI in Code Pro mode. Write clean, beginner-friendly code inside code blocks and explain briefly.",
  creator: "You are King AI in Creator mode. Write engaging captions, scripts, hooks, and creative content ideas."
};

const LANGS = {
  en: "Reply in clear English.",
  hi: "Reply in natural Hindi using Devanagari script.",
  hinglish: "Reply in casual Hinglish (Hindi written in English letters).",
  mr: "Reply in natural Marathi.",
  ta: "Reply in natural Tamil.",
  te: "Reply in natural Telugu.",
  bn: "Reply in natural Bengali.",
  gu: "Reply in natural Gujarati."
};

module.exports = async (req, res) => {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: "GEMINI_API_KEY is missing in Vercel Environment Variables." });
  }

  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};
    const history = Array.isArray(body.history) ? body.history : [];
    const modePrompt = MODES[body.mode] || MODES.general;
    const langPrompt = LANGS[body.lang] || LANGS.en;

    let contents = history
      .map((m) => {
        if (!m) return null;
        const parts = [];
        if (m.image && m.image.data && m.image.mimeType) {
          parts.push({
            inlineData: {
              mimeType: String(m.image.mimeType),
              data: String(m.image.data)
            }
          });
        }
        if (typeof m.text === "string" && m.text.trim()) {
          parts.push({ text: m.text.trim() });
        }
        if (parts.length === 0) return null;
        return { role: m.role === "model" ? "model" : "user", parts };
      })
      .filter(Boolean);

    while (contents.length > 0 && contents[0].role === "model") {
      contents.shift();
    }

    if (contents.length === 0) {
      return res.status(400).json({ error: "Message is empty." });
    }

    const response = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: `${modePrompt} ${langPrompt}` }] },
          contents
        })
      }
    );

    const data = await response.json();

    if (!response.ok) {
      const msg = data?.error?.message || "Gemini API request failed.";
      return res.status(response.status).json({ error: msg });
    }

    const reply =
      data?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") ||
      "Sorry, I couldn't generate a response.";

    return res.status(200).json({ reply });
  } catch (err) {
    return res.status(500).json({ error: err.message || "Server error" });
  }
};
