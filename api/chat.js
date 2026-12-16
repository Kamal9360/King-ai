const MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-3.6-flash",
  "gemini-4-hydrogen"
];

async function callModel(model, apiKey, payload) {
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(4500)
    }
  );
  const data = await response.json();
  return { response, data };
}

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

    const today = new Date().toLocaleDateString("en-IN", {
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric",
      timeZone: "Asia/Kolkata"
    });

    const systemText = [
      `You are King AI, a smart, helpful, and natural AI assistant. Today's date in India is ${today}.`,
      "Automatically detect and match the language and script of the user's message (reply in English if they write English, Hindi Devanagari if they write Hindi, Hinglish if they write Hindi using English letters, or any language they write or ask for).",
      "Automatically adapt your reply style to the task without mentioning modes: teach step-by-step with easy examples for study or math questions, give clean code blocks for programming questions, write engaging copy or scripts for creative requests, and give clear concise answers for general chat.",
      "Never use LaTeX symbols like $, \\frac, \\text, or \\mathbf—write math formulas cleanly in plain readable text (for example: Time = 30 / 5 = 6 days).",
      "Keep replies clear and concise unless the user asks for deep detail. Be honest if you do not have live real-time news or scores."
    ].join(" ");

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

    let lastStatus = 503;
    let lastError = "Servers are temporarily busy. Please tap Retry in a few seconds.";

    for (const model of MODELS) {
      try {
        let { response, data } = await callModel(model, apiKey, {
          systemInstruction: { parts: [{ text: systemText }] },
          contents,
          generationConfig: {
            thinkingConfig: {
              thinkingLevel: "MINIMAL",
              includeThoughts: true
            }
          }
        });

        if (response.status === 400) {
          ({ response, data } = await callModel(model, apiKey, {
            systemInstruction: { parts: [{ text: systemText }] },
            contents
          }));
        }

        if (response.ok) {
          const parts = data?.candidates?.[0]?.content?.parts || [];
          const thought = parts.filter((p) => p.thought && p.text).map((p) => p.text).join("\n").trim();
          const reply =
            parts.filter((p) => !p.thought && p.text).map((p) => p.text).join("").trim() ||
            "Sorry, I couldn't generate a response.";
          return res.status(200).json({ reply, thought });
        }

        lastStatus = response.status;
        lastError = data?.error?.message || lastError;

        if (![404, 429, 500, 502, 503, 504].includes(response.status)) {
          break;
        }
      } catch {
        lastError = "AI server timed out. Switching to backup...";
      }
    }

    const friendly =
      lastStatus === 503 || lastStatus === 429
        ? "AI servers are busy right now. Please tap Retry in a few seconds."
        : lastError;

    return res.status(lastStatus).json({ error: friendly });
  } catch (err) {
    return res.status(500).json({ error: err.message || "Server error" });
  }
};
