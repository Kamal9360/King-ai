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
      "Be honest if you do not have live real-time news, scores, or breaking updates rather than guessing."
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

    const response = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemText }] },
          contents,
          generationConfig: {
            thinkingConfig: {
              thinkingLevel: "LOW",
              includeThoughts: true
            }
          }
        })
      }
    );

    const data = await response.json();

    if (!response.ok) {
      const msg = data?.error?.message || "Gemini API request failed.";
      return res.status(response.status).json({ error: msg });
    }

    const parts = data?.candidates?.[0]?.content?.parts || [];
    const thought = parts.filter((p) => p.thought && p.text).map((p) => p.text).join("\n").trim();
    const reply =
      parts.filter((p) => !p.thought && p.text).map((p) => p.text).join("").trim() ||
      "Sorry, I couldn't generate a response.";

    return res.status(200).json({ reply, thought });
  } catch (err) {
    return res.status(500).json({ error: err.message || "Server error" });
  }
};
