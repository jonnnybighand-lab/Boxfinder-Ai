'use strict';
const express = require('express');
const path = require('path');
const QRCode = require('qrcode');
const app = express();
const PORT = Number(process.env.PORT || 3000);
const API_KEY = process.env.GEMINI_API_KEY || '';
const MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
app.disable('x-powered-by');
app.use(express.json({ limit: '18mb' }));
app.use((req, res, next) => {
  const origin = req.headers.origin || '';
  const allowed = (process.env.ALLOWED_ORIGIN || 'https://jonnnybighand-lab.github.io').split(',').map(x => x.trim());
  if (allowed.includes('*') || allowed.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin || '*');
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});
app.get('/api/health', (_req, res) => res.json({ ok: true, app: 'BoxFinder AI', aiConfigured: Boolean(API_KEY), model: MODEL }));
app.post('/api/qr', async (req, res) => {
  try {
    const value = typeof req.body?.value === 'string' ? req.body.value : '';
    if (!value || value.length > 2000) return res.status(400).json({ error: 'A QR value of 1–2000 characters is required.' });
    res.json({ dataUrl: await QRCode.toDataURL(value, { errorCorrectionLevel: 'M', margin: 2, width: 420 }) });
  } catch { res.status(500).json({ error: 'Could not create QR code.' }); }
});
app.post('/api/identify', async (req, res) => {
  if (!API_KEY) return res.status(503).json({ error: 'Google AI is not configured. Add GEMINI_API_KEY in the hosting service environment.' });
  const images = Array.isArray(req.body?.images) ? req.body.images.slice(0, 4) : [];
  if (!images.length || images.some(x => typeof x !== 'string' || !/^data:image\/(jpeg|png|webp);base64,/.test(x))) return res.status(400).json({ error: 'Please provide up to four JPEG, PNG, or WebP photos.' });
  try {
    const live = req.body?.mode === 'live';
    const prompt = live
      ? 'You are identifying objects for a personal storage inventory from a live camera frame. Return ONLY JSON in this exact shape: {"items":[{"name":"short specific object name","quantity":1,"category":"one category","description":"brief visible details"}]}. Identify only clearly visible physical objects that are useful to inventory. Return an empty items array if no distinct object is clear. Do not identify background, scenery, body parts, or the same object multiple times in one frame. Be conservative; do not guess.'
      : 'Identify visible physical objects for a personal storage-box inventory. Return ONLY JSON: {"items":[{"name":"short item name","quantity":1,"category":"category","description":"brief details"}]}. Include only clearly visible objects; do not guess hidden contents. Avoid duplicates.';
    const parts = [{ text: prompt }];
    for (const dataUrl of images) {
      const match = dataUrl.match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/);
      parts.push({ inline_data: { mime_type: match[1], data: match[2] } });
    }
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(MODEL)}:generateContent?key=${encodeURIComponent(API_KEY)}`;
    const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ contents: [{ role: 'user', parts }], generationConfig: { responseMimeType: 'application/json', temperature: 0.2, maxOutputTokens: 1200 } }) });
    const payload = await response.json();
    if (!response.ok) return res.status(response.status).json({ error: payload.error?.message || 'Google AI recognition request failed.' });
    const output = (payload.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('\n').trim();
    let parsed;
    try { parsed = JSON.parse(output.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')); }
    catch { return res.status(502).json({ error: 'Google AI returned a response that could not be read. Please try again.' }); }
    const items = Array.isArray(parsed.items) ? parsed.items.map(x => ({ name: String(x.name || '').trim().slice(0, 100), quantity: Math.max(1, Math.min(999, Number.parseInt(x.quantity, 10) || 1)), category: String(x.category || 'Other').trim().slice(0, 40), description: String(x.description || '').trim().slice(0, 500) })).filter(x => x.name).slice(0, 20) : [];
    res.json({ items });
  } catch (error) { res.status(502).json({ error: 'Could not contact Google AI. Check the server connection and try again.' }); }
});
app.get('/api/examples', async (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 100);
  if (!q) return res.json({ images: [] });
  try {
    const url = 'https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch=' + encodeURIComponent(q + ' object') + '&gsrnamespace=6&gsrlimit=4&prop=imageinfo&iiprop=url|extmetadata&iiurlwidth=240&format=json&origin=*';
    const r = await fetch(url, { headers: { 'User-Agent': 'BoxFinderAI/1.0 (inventory helper)' } });
    const d = await r.json();
    const images = Object.values(d.query?.pages || {}).map(p => ({ title: p.title, thumbnail: p.imageinfo?.[0]?.thumburl, pageUrl: 'https://commons.wikimedia.org/wiki/' + encodeURIComponent(p.title.replace(/ /g, '_')), license: p.imageinfo?.[0]?.extmetadata?.LicenseShortName?.value || '' })).filter(x => x.thumbnail && x.pageUrl);
    res.json({ images });
  } catch { res.json({ images: [] }); }
});
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));
app.get('*', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));
app.listen(PORT, '0.0.0.0', () => console.log(`BoxFinder AI listening on port ${PORT}`));
