const TOKEN   = process.env.TELEGRAM_BOT_TOKEN;
const CHAT_ID = process.env.TELEGRAM_CHAT_ID;
const REJECT  = process.env.TELEGRAM_REJECT_BOTS === '1';

async function readRaw(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return Buffer.concat(chunks);
}

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');

  if (req.method === 'OPTIONS') return res.status(204).end();

  if (req.method === 'GET') {
    return res.status(200).json({ ok: true, hasToken: !!TOKEN, hasChat: !!CHAT_ID, rejectBots: REJECT });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, description: 'Method not allowed' });
  }

  if (!TOKEN) {
    return res.status(500).json({ ok: false, description: 'TELEGRAM_BOT_TOKEN is not set' });
  }

  let payload;
  try {
    payload = JSON.parse((await readRaw(req)).toString('utf8') || '{}');
  } catch (e) {
    return res.status(400).json({ ok: false, description: 'Invalid JSON' });
  }

  // honeypot: drop the submission entirely when enabled
  if (REJECT && payload.is_bot) {
    return res.status(200).json({ ok: true, skipped: true });
  }

  const chatId = CHAT_ID || payload.chat_id;
  if (!chatId) {
    return res.status(400).json({ ok: false, description: 'No chat_id' });
  }

  const isPhoto = typeof payload.photo === 'string' && payload.photo.startsWith('data:image/');

  try {
    let url, init;

    if (isPhoto) {
      const m = payload.photo.match(/^data:(image\/[a-z+]+);base64,(.+)$/i);
      if (!m) return res.status(400).json({ ok: false, description: 'Bad image data' });

      const bytes = Buffer.from(m[2], 'base64');
      if (bytes.length > 3_500_000) {
        return res.status(413).json({ ok: false, description: 'Image too large' });
      }

      const fd = new FormData();
      fd.append('chat_id', String(chatId));
      fd.append('caption', String(payload.caption || '').slice(0, 1000));
      fd.append('photo', new Blob([bytes], { type: m[1] }), 'selfie.jpg');

      url = `https://api.telegram.org/bot${TOKEN}/sendPhoto`;
      init = { method: 'POST', body: fd };
    } else {
      const text = String(payload.text || '');
      if (!text) return res.status(400).json({ ok: false, description: 'Empty text' });

      url = `https://api.telegram.org/bot${TOKEN}/sendMessage`;
      init = {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          text: text.slice(0, 4000),
          parse_mode: payload.parse_mode === 'HTML' ? 'HTML' : undefined,
          disable_web_page_preview: true
        })
      };
    }

    const r = await fetch(url, init);
    const txt = await r.text();
    res.status(r.status).setHeader('content-type', 'application/json').send(txt);
  } catch (e) {
    res.status(502).json({ ok: false, description: 'Upstream: ' + e.message });
  }
};

module.exports.config = { api: { bodyParser: false } };
