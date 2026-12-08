import express from "express";
const router = express.Router();

router.post("/tts", async (req, res) => {
  try {
    const { text, lang = "uz" } = req.body || {};
    if (!text) return res.status(400).json({ error: "text kerak" });
    if (!process.env.AISHA_API_KEY) {
      return res.status(500).json({ error: "AISHA_API_KEY topilmadi" });
    }

    const form = new FormData();
    form.append("transcript", String(text).slice(0, 1000));
    form.append("language", lang);
    form.append("model", "Gulnoza");
    form.append("mood", "Neutral");
    form.append("speed", "1.0");

    const r = await fetch("https://back.aisha.group/api/v1/tts/post/", {
      method: "POST",
      headers: {
        "X-Api-Key": process.env.AISHA_API_KEY,
        "Accept-Language": lang,
      },
      body: form,
    });

    const data = await r.json().catch(() => null);
    if (!r.ok) {
      return res.status(502).json({ error: "TTS xatosi", status: r.status, details: data });
    }
    res.json(data);
  } catch (e) {
    console.error("TTS error:", e);
    res.status(500).json({ error: "Server xatosi" });
  }
});

export default router;