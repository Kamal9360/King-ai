module.exports = async (req, res) => {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  const token = process.env.CLOUDFLARE_API_TOKEN;
  if (!accountId || !token) {
    return res.status(400).json({
      error: "To generate or edit images, add CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN in Vercel Settings (free, no card needed)."
    });
  }

  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};
    const prompt = String(body.prompt || "").trim();
    if (!prompt) return res.status(400).json({ error: "Prompt is empty." });

    const hasImage = body.image && body.image.data;
    let url, fetchOptions;

    if (hasImage) {
      url = `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/@cf/black-forest-labs/flux-2-klein-4b`;
      const form = new FormData();
      const buf = Buffer.from(String(body.image.data), "base64");
      const mime = String(body.image.mimeType || "image/jpeg");
      form.append("prompt", prompt);
      form.append("input_image_0", new Blob([buf], { type: mime }), "input.jpg");
      form.append("width", String(body.width || 768));
      form.append("height", String(body.height || 768));
      fetchOptions = {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: form,
        signal: AbortSignal.timeout(9500)
      };
    } else {
      url = `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/@cf/black-forest-labs/flux-1-schnell`;
      fetchOptions = {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ prompt, steps: 4 }),
        signal: AbortSignal.timeout(9500)
      };
    }

    const cfRes = await fetch(url, fetchOptions);
    const cType = cfRes.headers.get("content-type") || "";

    if (!cfRes.ok) {
      let msg = "Image request failed.";
      try {
        const errJson = await cfRes.json();
        msg = errJson?.errors?.[0]?.message || errJson?.error || msg;
      } catch {}
      return res.status(cfRes.status).json({ error: msg });
    }

    if (cType.includes("application/json")) {
      const data = await cfRes.json();
      const b64 = data?.result?.image || data?.image;
      if (!b64) return res.status(500).json({ error: "No image returned." });
      return res.status(200).json({ image: { mimeType: "image/jpeg", data: b64 } });
    }

    const arrBuf = await cfRes.arrayBuffer();
    const b64 = Buffer.from(arrBuf).toString("base64");
    return res.status(200).json({ image: { mimeType: cType || "image/png", data: b64 } });
  } catch (err) {
    return res.status(500).json({ error: err.message || "Image server error" });
  }
};
