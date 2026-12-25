import express from 'express';
import multer from 'multer';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import sharp from 'sharp';
import { createWorker, PSM } from 'tesseract.js';

dotenv.config();
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const app = express();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 25 * 1024 * 1024,
    fieldSize: 25 * 1024 * 1024
  }
});

const croppedDir = path.join(__dirname, 'cropped_slots');
const croppedEndDir = path.join(__dirname, 'cropped_end_ranks');
const croppedEndKillsDir = path.join(__dirname, 'cropped_end_kills');
const debugEndDir = path.join(__dirname, 'debug_end_ss');
const zonesFilePath = path.join(__dirname, 'zones.json');

fs.mkdirSync(croppedDir, { recursive: true });
fs.mkdirSync(croppedEndDir, { recursive: true });
fs.mkdirSync(croppedEndKillsDir, { recursive: true });
fs.mkdirSync(debugEndDir, { recursive: true });

app.use(express.json({ limit: '25mb' }));
app.use(express.static(__dirname));
app.use(express.static(path.join(__dirname, 'public')));
app.use('/cropped_slots', express.static(croppedDir));
app.use('/cropped_end_ranks', express.static(croppedEndDir));
app.use('/cropped_end_kills', express.static(croppedEndKillsDir));
app.use('/debug_end_ss', express.static(debugEndDir));

const DEFAULT_ZONES = {
  left: [
    { row: 0.445, col: 0.10, w: 0.042, h: 0.34 },
    { row: 0.885, col: 0.10, w: 0.042, h: 0.34 },
    { row: 0.445, col: 0.56, w: 0.042, h: 0.34 },
    { row: 0.885, col: 0.56, w: 0.042, h: 0.34 }
  ],
  right: [
    { row: 0.342, col: 0.08, w: 0.036, h: 0.36 },
    { row: 0.798, col: 0.08, w: 0.036, h: 0.36 },
    { row: 0.342, col: 0.54, w: 0.036, h: 0.36 },
    { row: 0.798, col: 0.54, w: 0.036, h: 0.36 }
  ],
  ignLeft: [
    { row: 0.145, col: 0.10, w: 0.22, h: 0.34 },
    { row: 0.605, col: 0.10, w: 0.22, h: 0.34 },
    { row: 0.145, col: 0.56, w: 0.22, h: 0.34 },
    { row: 0.605, col: 0.56, w: 0.22, h: 0.34 }
  ],
  ignRight: [
    { row: 0.135, col: 0.08, w: 0.22, h: 0.36 },
    { row: 0.595, col: 0.08, w: 0.22, h: 0.36 },
    { row: 0.135, col: 0.54, w: 0.22, h: 0.36 },
    { row: 0.595, col: 0.54, w: 0.22, h: 0.36 }
  ],
  extra_zones: {
    endLeftLoop: { startRank: 1, count: 5, ymin: 0.225, xmin: 0.090, xmax: 0.536, h: 0.130 },
    endRightLoopA: { startRank: 6, count: 5, ymin: 0.228, xmin: 0.532, xmax: 0.895, h: 0.112 },
    endRightLoopB: { startRank: 6, count: 6, ymin: 0.199, xmin: 0.532, xmax: 0.895, h: 0.110 },
    rankLeft: [{ row: 0.1, col: 0.09, w: 0.1, h: 0.85 }],
    rankRight: [{ row: 0.03, col: 0.05, w: 0.1, h: 0.85 }],
    endRightBottom: [
      { fallbackRank: 11, ymin: 0.622, xmin: 0.532, ymax: 0.762, xmax: 0.895 },
      { fallbackRank: 12, ymin: 0.727, xmin: 0.532, ymax: 0.867, xmax: 0.895 }
    ]
  }
};

function buildBoxesFromLoop(cfg, fallbackArray = []) {
  if (!cfg || typeof cfg.ymin !== 'number' || typeof cfg.h !== 'number') {
    return Array.isArray(fallbackArray) ? fallbackArray : [];
  }
  const startRank = Number.isFinite(cfg.startRank) ? cfg.startRank : 1;
  const count = Number.isFinite(cfg.count) ? cfg.count : 5;
  const cardH = Math.max(0.01, cfg.h);
  const xmin = cfg.xmin;
  const xmax = cfg.xmax;

  const boxes = [];
  for (let i = 0; i < count; i++) {
    const ymin = cfg.ymin + i * cardH;
    const ymax = Math.min(0.99, ymin + cardH);
    boxes.push({
      hintRank: startRank + i,
      fallbackRank: startRank + i,
      ymin: Number(ymin.toFixed(4)),
      xmin,
      ymax: Number(ymax.toFixed(4)),
      xmax
    });
  }
  return boxes;
}

function buildMergedZones(parsed, zoneError) {
  const extra = parsed.extra_zones || {};
  const loopA = extra.endRightLoopA || extra.endRightLoop || DEFAULT_ZONES.extra_zones.endRightLoopA;
  const loopB = extra.endRightLoopB || extra.endRightLoop || DEFAULT_ZONES.extra_zones.endRightLoopB;

  const endLeft = buildBoxesFromLoop(extra.endLeftLoop, parsed.endLeft || DEFAULT_ZONES.extra_zones.endLeftLoop);
  const endRightLoopA = buildBoxesFromLoop(loopA, DEFAULT_ZONES.extra_zones.endRightLoopA);
  const endRightLoopB = buildBoxesFromLoop(loopB, DEFAULT_ZONES.extra_zones.endRightLoopB);

  return {
    left: Array.isArray(parsed.left) ? parsed.left : DEFAULT_ZONES.left,
    right: Array.isArray(parsed.right) ? parsed.right : DEFAULT_ZONES.right,
    ignLeft: Array.isArray(parsed.ignLeft) ? parsed.ignLeft : DEFAULT_ZONES.ignLeft,
    ignRight: Array.isArray(parsed.ignRight) ? parsed.ignRight : DEFAULT_ZONES.ignRight,
    extra_zones: extra,
    rankLeft: Array.isArray(extra.rankLeft) ? extra.rankLeft : DEFAULT_ZONES.extra_zones.rankLeft,
    rankRight: Array.isArray(extra.rankRight) ? extra.rankRight : DEFAULT_ZONES.extra_zones.rankRight,
    endLeft,
    endRightLoopA,
    endRightLoopB,
    endRightTop: endRightLoopA,
    endRightBottom: Array.isArray(extra.endRightBottom) ? extra.endRightBottom : DEFAULT_ZONES.extra_zones.endRightBottom,
    _zoneError: zoneError
  };
}

function loadZones() {
  try {
    if (!fs.existsSync(zonesFilePath)) {
      fs.writeFileSync(zonesFilePath, JSON.stringify(DEFAULT_ZONES, null, 2));
      return buildMergedZones(DEFAULT_ZONES, null);
    }
    const parsed = JSON.parse(fs.readFileSync(zonesFilePath, 'utf8'));
    return buildMergedZones(parsed, null);
  } catch (err) {
    console.error('ZONES_JSON_ERROR:', err.message);
    return buildMergedZones(DEFAULT_ZONES, err.message);
  }
}

app.get('/', (req, res) => {
  const rootPath = path.join(__dirname, 'index.html');
  const publicPath = path.join(__dirname, 'public', 'index.html');
  if (fs.existsSync(rootPath)) return res.sendFile(rootPath);
  if (fs.existsSync(publicPath)) return res.sendFile(publicPath);
  res.status(404).json({ error: 'index.html not found.' });
});

app.get('/api/zones', (req, res) => {
  res.json(loadZones());
});

app.get('/api/debug-end-cards', async (req, res) => {
  try {
    const files = await fs.promises.readdir(croppedEndDir);
    const cards = files
      .map(name => {
        const m = /^end_rank_(\d+)\.png$/i.exec(name);
        if (!m) return null;
        const rank = parseInt(m[1], 10);
        const stat = fs.statSync(path.join(croppedEndDir, name));
        return {
          rank,
          fileName: name,
          url: '/cropped_end_ranks/' + name + '?t=' + stat.mtimeMs,
          updatedAt: stat.mtimeMs
        };
      })
      .filter(Boolean)
      .sort((a, b) => a.rank - b.rank);
    res.json({ cards });
  } catch (err) {
    res.status(500).json({ error: err.message, cards: [] });
  }
});

app.post('/api/debug-end-ss', upload.single('endSs'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'endSs file required' });
    const slot = req.body?.slot === 'overflow' ? 'overflow.png' : 'primary.png';
    await fs.promises.writeFile(path.join(debugEndDir, slot), req.file.buffer);
    res.json({ success: true, url: '/debug_end_ss/' + slot + '?t=' + Date.now() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/debug-zones', (req, res) => {
  res.type('html').send(`<!doctype html>
<html>
<head>
  <title>Live Zone Tuner</title>
  <style>
    body { background: #090d16; color: #f8fafc; font-family: system-ui, sans-serif; padding: 14px; margin: 0; }
    .bar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-bottom: 12px; font-size: 13px; }
    button, select, label { background: #1e293b; color: #fff; border: 1px solid #334155; padding: 6px 10px; border-radius: 6px; cursor: pointer; }
    button.active { background: #f59e0b; color: #090d16; font-weight: 700; border-color: #f59e0b; }
    .stage { position: relative; display: inline-block; max-width: 100%; }
    #card { display: block; max-width: 100%; width: 960px; border: 1px solid #334155; border-radius: 6px; }
    #ov { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
    .strip { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
    .thumb { background: #111827; border: 1px solid #334155; border-radius: 6px; padding: 4px 8px; font-size: 12px; font-family: monospace; cursor: pointer; color: #e2e8f0; }
    .thumb.active { border-color: #f59e0b; color: #fbbf24; background: #1f2937; }
    .note { margin-top: 8px; font-size: 12px; color: #94a3b8; }
  </style>
</head>
<body>
  <div class="bar">
    <select id="viewMode" onchange="loadImg()">
      <option value="ss_primary">Full SS: 1st (1-10)</option>
      <option value="ss_overflow">Full SS: 2nd (11-12)</option>
      <option value="card">Cropped Card (Rank #)</option>
    </select>
    <label>
      Load SS
      <input type="file" id="pickSs" accept="image/*" style="display:none" onchange="uploadSs(this)" />
    </label>
    <button id="btnEndLeft" class="active" onclick="setGrp('endLeft')">End 1–5 (Loop)</button>
    <button id="btnEndRightLoopA" onclick="setGrp('endRightLoopA')">Right Loop A</button>
    <button id="btnEndRightLoopB" onclick="setGrp('endRightLoopB')">Right Loop B</button>
    <button id="btnEndRightBottom" onclick="setGrp('endRightBottom')">End 11–12</button>
    <button id="btnLeft" onclick="setGrp('left')">Kills 1–5</button>
    <button id="btnRight" onclick="setGrp('right')">Kills 6–12</button>
    <button id="btnIgnLeft" onclick="setGrp('ignLeft')">IGN 1–5</button>
    <button id="btnIgnRight" onclick="setGrp('ignRight')">IGN 6–12</button>
    <button id="btnRankLeft" onclick="setGrp('rankLeft')">Rank 1–5</button>
    <button id="btnRankRight" onclick="setGrp('rankRight')">Rank 6–12</button>
    <select id="rk" onchange="selectRank(this.value)">
      ${[1,2,3,4,5,6,7,8,9,10,11,12].map(n => `<option value="${n}">Rank ${n}</option>`).join('')}
    </select>
    <button onclick="refreshCards(true)">Refresh Cards</button>
    <span id="status" style="font-family:monospace;color:#34d399;">Live ●</span>
  </div>
  <div class="stage">
    <img id="card" alt="Run a match or load a Full End SS" />
    <canvas id="ov"></canvas>
  </div>
  <div id="rankStrip" class="strip"></div>
  <div class="note">1st SS: Left + Right Loop A | 2nd SS: Right Loop B + badge-first 11–12 fallback.</div>
  <script>
    let grp = 'endLeft';
    let cardMap = new Map();
    const img = document.getElementById('card');
    const ov = document.getElementById('ov');
    const ctx = ov.getContext('2d');
    const colors = ['#22c55e', '#38bdf8', '#f59e0b', '#f43f5e'];
    const btnMap = {
      left: 'btnLeft', right: 'btnRight',
      ignLeft: 'btnIgnLeft', ignRight: 'btnIgnRight',
      rankLeft: 'btnRankLeft', rankRight: 'btnRankRight',
      endLeft: 'btnEndLeft', endRightLoopA: 'btnEndRightLoopA',
      endRightLoopB: 'btnEndRightLoopB', endRightBottom: 'btnEndRightBottom'
    };

    function renderStrip() {
      const strip = document.getElementById('rankStrip');
      const currentRank = parseInt(document.getElementById('rk').value, 10);
      const isCardMode = document.getElementById('viewMode').value === 'card';
      strip.innerHTML = '';
      for (let r = 1; r <= 12; r++) {
        const info = cardMap.get(r);
        const btn = document.createElement('button');
        btn.className = 'thumb' + (isCardMode && currentRank === r ? ' active' : '');
        btn.textContent = info ? ('Rank #' + r + ' ✓') : ('Rank #' + r);
        btn.onclick = () => {
          document.getElementById('viewMode').value = 'card';
          document.getElementById('rk').value = String(r);
          if (grp.startsWith('ign')) setGrp(r >= 6 ? 'ignRight' : 'ignLeft');
          else if (grp.startsWith('rank')) setGrp(r >= 6 ? 'rankRight' : 'rankLeft');
          else setGrp(r >= 6 ? 'right' : 'left');
          loadImg();
        };
        strip.appendChild(btn);
      }
    }

    async function refreshCards(forceLoad = false) {
      try {
        const res = await fetch('/api/debug-end-cards?t=' + Date.now(), { cache: 'no-store' });
        if (!res.ok) return;
        const data = await res.json();
        cardMap = new Map((data.cards || []).map(c => [c.rank, c]));
        renderStrip();
        if (forceLoad && document.getElementById('viewMode').value === 'card') loadImg();
      } catch {}
    }

    function selectRank(r) {
      const num = parseInt(r, 10);
      if (document.getElementById('viewMode').value === 'card') {
        if (grp.startsWith('ign')) setGrp(num >= 6 ? 'ignRight' : 'ignLeft');
        else if (grp.startsWith('rank')) setGrp(num >= 6 ? 'rankRight' : 'rankLeft');
        else if (grp === 'left' || grp === 'right') setGrp(num >= 6 ? 'right' : 'left');
        loadImg();
      }
      renderStrip();
    }

    function setGrp(g) {
      grp = g;
      Object.entries(btnMap).forEach(([k, id]) => {
        document.getElementById(id).classList.toggle('active', k === g);
      });
      const modeEl = document.getElementById('viewMode');
      const rkEl = document.getElementById('rk');
      if (g === 'endLeft' || g === 'endRightLoopA' || g === 'endRightLoopB') {
        if (modeEl.value !== 'ss_primary') { modeEl.value = 'ss_primary'; loadImg(); }
      } else if (g === 'endRightBottom') {
        if (modeEl.value !== 'ss_overflow') { modeEl.value = 'ss_overflow'; loadImg(); }
      } else {
        modeEl.value = 'card';
        if (g === 'left' || g === 'ignLeft' || g === 'rankLeft') {
          if (parseInt(rkEl.value, 10) >= 6) rkEl.value = '1';
        } else {
          if (parseInt(rkEl.value, 10) < 6) rkEl.value = '6';
        }
        loadImg();
      }
      renderStrip();
      tick();
    }

    async function uploadSs(input) {
      const file = input.files && input.files[0];
      if (!file) return;
      const mode = document.getElementById('viewMode').value;
      const slot = mode === 'ss_overflow' ? 'overflow' : 'primary';
      const fd = new FormData();
      fd.append('slot', slot);
      fd.append('endSs', file);
      const res = await fetch('/api/debug-end-ss', { method: 'POST', body: fd });
      const data = await res.json();
      if (data.url) {
        if (mode === 'card') document.getElementById('viewMode').value = 'ss_primary';
        img.src = data.url;
      }
      input.value = '';
    }

    function loadImg() {
      const mode = document.getElementById('viewMode').value;
      const r = parseInt(document.getElementById('rk').value, 10);
      const t = Date.now();
      if (mode === 'ss_primary') img.src = '/debug_end_ss/primary.png?t=' + t;
      else if (mode === 'ss_overflow') img.src = '/debug_end_ss/overflow.png?t=' + t;
      else {
        const card = cardMap.get(r);
        img.src = card ? card.url : ('/cropped_end_ranks/end_rank_' + r + '.png?t=' + t);
      }
      renderStrip();
    }

    async function tick() {
      const statusEl = document.getElementById('status');
      try {
        const res = await fetch('/api/zones?t=' + Date.now(), { cache: 'no-store' });
        if (!res.ok) {
          statusEl.textContent = 'HTTP ' + res.status;
          statusEl.style.color = '#f43f5e';
          return;
        }
        const z = await res.json();
        if (z._zoneError) {
          statusEl.textContent = 'JSON ERR: ' + z._zoneError;
          statusEl.style.color = '#f43f5e';
          return;
        }
        const a = z.extra_zones?.endRightLoopA;
        const b = z.extra_zones?.endRightLoopB;
        statusEl.textContent =
          'Live ● A:' + (a ? (a.ymin + '/' + a.h) : '-') +
          ' | B:' + (b ? (b.ymin + '/' + b.h) : '-') +
          ' | Cards:' + cardMap.size + '/12';
        statusEl.style.color = '#34d399';

        const list = z[grp] || [];
        ov.width = img.clientWidth || 960;
        ov.height = img.clientHeight || 540;
        ctx.clearRect(0, 0, ov.width, ov.height);

        list.forEach((box, i) => {
          if (typeof box.ymin === 'number') {
            const clamped = box.ymax >= 0.99;
            const x = box.xmin * ov.width;
            const y = box.ymin * ov.height;
            const w = (box.xmax - box.xmin) * ov.width;
            const h = (box.ymax - box.ymin) * ov.height;
            ctx.save();
            ctx.strokeStyle = clamped ? '#f43f5e' : colors[i % 4];
            ctx.lineWidth = 2;
            if (clamped) ctx.setLineDash([6, 4]);
            ctx.strokeRect(x, y, w, h);
            ctx.fillStyle = clamped ? '#f43f5e' : colors[i % 4];
            ctx.font = 'bold 12px monospace';
            const tag = box.hintRank || box.fallbackRank || (i + 1);
            ctx.fillText(
              '#' + tag + ' [' + box.ymin.toFixed(3) + '-' + box.ymax.toFixed(3) + ']' + (clamped ? ' CLAMPED' : ''),
              x + 4,
              Math.max(14, y + 14)
            );
            ctx.restore();
          } else {
            const x = box.row * ov.width;
            const y = box.col * ov.height;
            const w = box.w * ov.width;
            const h = box.h * ov.height;
            const prefix = grp.startsWith('ign') ? 'P' : (grp.startsWith('rank') ? 'R' : 'K');
            ctx.strokeStyle = colors[i % 4];
            ctx.lineWidth = 2;
            ctx.strokeRect(x, y, w, h);
            ctx.fillStyle = colors[i % 4];
            ctx.font = 'bold 12px monospace';
            ctx.fillText(prefix + (i + 1), x + 2, y + 12);
          }
        });
      } catch {
        statusEl.textContent = 'Fetch Err';
        statusEl.style.color = '#f43f5e';
      }
    }

    img.onload = tick;
    refreshCards(false).then(loadImg);
    setInterval(tick, 600);
    setInterval(() => refreshCards(false), 2000);
  </script>
</body>
</html>`);
});

app.get('/api/template-image', (req, res) => {
  const requested = req.query.template || 'fse_official';
  let targetFiles = ['FSE OS.jpeg', 'template.jpeg'];
  if (requested === 'per_match_pt') targetFiles = ['per_match_pt_2.jpeg', 'per_match_pt.jpeg', 'per_match_pt.png'];
  else if (requested === 'monsoon_clash_s2') targetFiles = ['monsoon_clash_s2.jpeg', 'monsoon_clash_s2.png'];
  else if (requested === 'iconic_bash_s2') targetFiles = ['IB_S2.jpeg', 'ib_s2.jpeg', 'IB_S2.png'];
  else if (requested === 'diwali_cup') targetFiles = ['diwali_cup.jpeg', 'diwali_cup.png', 'Diwali_Cup_S1.png'];
  for (const name of targetFiles) {
    const p1 = path.join(__dirname, name);
    const p2 = path.join(__dirname, 'public', name);
    if (fs.existsSync(p1)) return res.sendFile(p1);
    if (fs.existsSync(p2)) return res.sendFile(p2);
  }
  res.status(404).send('Template image not found');
});

function clampExtract(w, h, left, top, width, height) {
  const safeLeft = Math.max(0, Math.min(w - 1, Math.round(left)));
  const safeTop = Math.max(0, Math.min(h - 1, Math.round(top)));
  const safeWidth = Math.max(1, Math.min(w - safeLeft, Math.round(width)));
  const safeHeight = Math.max(1, Math.min(h - safeTop, Math.round(height)));
  return { left: safeLeft, top: safeTop, width: safeWidth, height: safeHeight };
}

// =========================================================================
// LOCAL OCR ONLY - NO AI, NO API KEY, NO INTERNET, SIRF TESSERACT
// =========================================================================
let ocrWorkerPromise = null;
let workerQueue = Promise.resolve();

async function getOcrWorker() {
  if (!ocrWorkerPromise) {
    ocrWorkerPromise = (async () => {
      const worker = await createWorker('eng');
      await worker.setParameters({ preserve_interword_spaces: '1' });
      return worker;
    })();
  }
  return ocrWorkerPromise;
}

async function runOcr(buffer, params = {}, psm = PSM.SINGLE_WORD) {
  const task = workerQueue.then(async () => {
    try {
      const worker = await getOcrWorker();
      await worker.setParameters({
        tessedit_char_whitelist: '',
        preserve_interword_spaces: '1',
        tessedit_pageseg_mode: psm,
        ...params
      });
      const { data } = await worker.recognize(buffer);
      return data?.text || '';
    } catch {
      return '';
    }
  });
  workerQueue = task.catch(() => {});
  return task;
}

async function makeLightDisplayCrop(rawCropBuf, targetWidth = 240, maxHeight = 140) {
  const meta = await sharp(rawCropBuf).metadata();
  const origW = meta.width || targetWidth;
  const origH = meta.height || 64;
  const ratio = Math.min(targetWidth / origW, maxHeight / origH, 3);
  const w = Math.max(80, Math.round(origW * ratio));
  const h = Math.max(36, Math.round(origH * ratio));

  const base = await sharp(rawCropBuf)
    .resize({ width: w, height: h, fit: 'fill' })
    .grayscale()
    .toBuffer();

  const fadedText = await sharp(base)
    .modulate({ brightness: 1.45, saturation: 0.15 })
    .linear(1.8, -45)
    .png()
    .toBuffer();

  return sharp({
    create: {
      width: w,
      height: h,
      channels: 4,
      background: { r: 238, g: 242, b: 247, alpha: 1 }
    }
  })
    .composite([{ input: fadedText, blend: 'darken' }])
    .png()
    .toBuffer();
}

function cleanIgn(str = '') {
  return String(str || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function matchEndCardByAnyIgn(endPlayers = [], endOcrText = '', lobbySlots = []) {
  const cleanEndIgns = (endPlayers || []).map(cleanIgn).filter(x => x.length >= 3);
  const endBlobClean = cleanIgn(`${endOcrText || ''} ${(endPlayers || []).join(' ')}`);

  let bestSlot = null;
  let bestHits = 0;
  let bestScore = 0;

  for (const slot of lobbySlots || []) {
    if (!slot || slot.slot == null) continue;
    const lobbyPlayers = (slot.players || []).map(cleanIgn).filter(x => x.length >= 3);
    const lobbyTeam = cleanIgn(slot.teamName || '');

    let hits = 0;
    let score = 0;

    for (const eIgn of cleanEndIgns) {
      const matchedPlayer = lobbyPlayers.some(lIgn => eIgn.includes(lIgn) || lIgn.includes(eIgn));
      if (matchedPlayer) {
        hits += 1;
        score += 10;
      } else if (lobbyTeam.length >= 3 && (eIgn.includes(lobbyTeam) || lobbyTeam.includes(eIgn))) {
        score += 5;
      }
    }

    if (hits === 0 && lobbyPlayers.some(lIgn => endBlobClean.includes(lIgn))) {
      hits = 1;
      score += 6;
    }

    if (hits >= 1 && (hits > bestHits || (hits === bestHits && score > bestScore))) {
      bestHits = hits;
      bestScore = score;
      bestSlot = slot;
    }
  }

  return bestSlot ? { slot: bestSlot, hits: bestHits, score: bestScore } : null;
}

function autoMatchSlotsToResults(lobbySlots = [], results = []) {
  const usedSlots = new Set();
  const sorted = [...results].sort((a, b) => a.rank - b.rank);

  for (const row of sorted) {
    const available = (lobbySlots || []).filter(s => s && s.slot != null && !usedSlots.has(s.slot));
    const match = matchEndCardByAnyIgn(row.endPlayers, row.endOcrText, available);
    if (match) {
      usedSlots.add(match.slot.slot);
      row.matchedSlot = match.slot.slot;
      row.teamName = match.slot.teamName || `Slot ${match.slot.slot}`;
      row.matchScore = match.score;
      row.ignHits = match.hits;
    } else {
      row.matchScore = 0;
      row.ignHits = 0;
    }
  }
  return sorted;
}

// =========================================================================
// PART 1: LOBBY - FIXED GRID
// =========================================================================
function getLobbyBoxes(w, h) {
  const gx1 = w * 0.310, gx2 = w * 0.992, gy1 = h * 0.125, gy2 = h * 0.755;
  const midX = (gx1 + gx2) / 2, midY = (gy1 + gy2) / 2;
  return [
    { offset: 1, rect: clampExtract(w, h, gx1, gy1 + 12, midX - gx1, (midY + 15) - (gy1 + 12)) },
    { offset: 2, rect: clampExtract(w, h, midX, gy1 + 12, gx2 - midX, (midY + 15) - (gy1 + 12)) },
    { offset: 3, rect: clampExtract(w, h, gx1, midY + 12, midX - gx1, (gy2 + 15) - (midY + 12)) },
    { offset: 4, rect: clampExtract(w, h, midX, midY + 12, gx2 - midX, (gy2 + 15) - (midY + 12)) }
  ];
}

async function extractLobbySlotOnce(slotBuffer) {
  const meta = await sharp(slotBuffer).metadata();
  const sw = meta.width, sh = meta.height;
  if (!sw || !sh) return { teamName: '', players: [], fetchedNum: null };
  const leftRect = clampExtract(sw, sh, sw * 0.01, sh * 0.18, sw * 0.11, sh * 0.64);
  const leftBuf = await sharp(slotBuffer).extract(leftRect).resize({ width: Math.max(200, Math.round(leftRect.width * 5)) }).grayscale().negate().normalize().png().toBuffer();
  const fullBuf = await sharp(slotBuffer).resize({ width: Math.max(900, Math.round(sw * 2)) }).grayscale().linear(1.5, -20).sharpen().png().toBuffer();
  const [numRaw, fullText] = await Promise.all([
    runOcr(leftBuf, { tessedit_char_whitelist: '0123456789' }, PSM.SINGLE_LINE),
    runOcr(fullBuf, {}, PSM.AUTO)
  ]);
  const num = parseInt(String(numRaw || '').replace(/[^0-9]/g, ''), 10);
  const fetchedNum = num >= 1 && num <= 12 ? num : null;
  const lines = String(fullText || '').split('\n').map(l => l.replace(/[^A-Za-z0-9_.\- ]/g, '').trim().replace(/\s+/g, ' ')).filter(l => l.length >= 2);
  const teamName = lines[0] || '';
  const players = lines.slice(1, 5).filter(p => p.length >= 2);
  return { teamName, players, fetchedNum };
}

function inferSheetGroupBase(nums, fallbackIndex) {
  if (!nums || nums.length === 0) return fallbackIndex * 4;
  let g0 = 0, g4 = 0, g8 = 0;
  for (const n of nums) {
    if (n >= 9) g8++;
    else if (n >= 5) g4++;
    else g0++;
  }
  if (g8 >= g4 && g8 >= g0 && g8 > 0) return 8;
  if (g4 >= g0 && g4 > 0) return 4;
  if (g0 > 0) return 0;
  return fallbackIndex * 4;
}

async function buildCroppedSlotsFromFiles(files) {
  const imageVars = [files[0], files[1], files[2]].filter(Boolean);
  const slotMap = new Map();
  const imageBundles = [];

  for (let idx = 0; idx < imageVars.length; idx++) {
    const imgFile = imageVars[idx];
    const meta = await sharp(imgFile.buffer).metadata();
    const boxes = getLobbyBoxes(meta.width, meta.height);
    const cards = await Promise.all(boxes.map(async (box) => {
      const croppedBuf = await sharp(imgFile.buffer).extract(box.rect).png().toBuffer();
      const { teamName, players, fetchedNum } = await extractLobbySlotOnce(croppedBuf);
      return { offset: box.offset, fetchedNum, rect: box.rect, croppedBuf, teamName, lobbyPlayers: players };
    }));
    const detectedNums = cards.map(c => c.fetchedNum).filter(Boolean);
    imageBundles.push({ fileIndex: idx, inferredBase: inferSheetGroupBase(detectedNums, idx), cards });
  }

  const usedBases = new Set();
  for (const b of imageBundles) {
    if (!usedBases.has(b.inferredBase)) {
      b.groupBase = b.inferredBase;
      usedBases.add(b.inferredBase);
    } else {
      b.groupBase = null;
    }
  }
  for (let i = 0; i < imageBundles.length; i++) {
    if (imageBundles[i].groupBase === null) {
      const freeBase = [0, 4, 8].find(x => !usedBases.has(x)) ?? i * 4;
      imageBundles[i].groupBase = freeBase;
      usedBases.add(freeBase);
    }
  }

  for (const bundle of imageBundles) {
    for (const card of bundle.cards) {
      const slotNum = bundle.groupBase + card.offset;
      if (slotNum >= 1 && slotNum <= 12 && !slotMap.has(slotNum)) {
        const fileName = `slot_${slotNum}.png`;
        await fs.promises.writeFile(path.join(croppedDir, fileName), card.croppedBuf);
        const lightLobbyBuf = await makeLightDisplayCrop(card.croppedBuf, 460, 220);
        slotMap.set(slotNum, {
          slot: slotNum,
          teamName: card.teamName,
          players: card.lobbyPlayers,
          fileName,
          imageUrl: `/cropped_slots/${fileName}?t=${Date.now()}`,
          croppedImage: `data:image/png;base64,${lightLobbyBuf.toString('base64')}`,
          rawCroppedImage: `data:image/png;base64,${card.croppedBuf.toString('base64')}`,
          coords: card.rect
        });
      }
    }
  }

  return Array.from(slotMap.values()).sort((a, b) => a.slot - b.slot);
}

app.post('/api/crop-slots', upload.array('lobbyImages', 3), async (req, res) => {
  try {
    if (!req.files || req.files.length === 0) return res.status(400).json({ error: 'Upload 1 to 3 lobby screenshots' });
    const slots = await buildCroppedSlotsFromFiles(req.files);
    res.json({ success: true, totalSlots: slots.length, slots });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/extract-lobby', upload.array('lobbyImages', 5), async (req, res) => {
  try {
    if (!req.files || req.files.length === 0) return res.status(400).json({ error: 'Upload lobby screenshots' });
    const slots = await buildCroppedSlotsFromFiles(req.files);
    res.json({ success: true, data: slots, slots });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// =========================================================================
// PART 2: END SS - SEPARATE 1ST (LEFT + LOOP A) & 2ND (LOOP B + 11-12 FB)
// =========================================================================
async function extractRankFromCardWithLightBg(cardBuffer, fallbackRank = null, rankNum = 0) {
  const meta = await sharp(cardBuffer).metadata();
  const cw = meta.width, ch = meta.height;
  if (!cw || !ch) return { rank: fallbackRank, rankCropImage: '' };

  const zones = loadZones();
  const list = rankNum >= 6 ? zones.rankRight : zones.rankLeft;
  const rz = (list && list[0]) || { row: 0.01, col: 0.05, w: 0.22, h: 0.35 };

  const rankRect = clampExtract(cw, ch, rz.row * cw, rz.col * ch, rz.w * cw, rz.h * ch);
  const rawRankBuf = await sharp(cardBuffer).extract(rankRect).png().toBuffer();
  const lightRankBuf = await makeLightDisplayCrop(rawRankBuf, 160, 80);
  const rankCropImage = `data:image/png;base64,${lightRankBuf.toString('base64')}`;

  const ocrBuf = await sharp(lightRankBuf).resize({ width: 520 }).png().toBuffer();
  const txt = await runOcr(ocrBuf, { tessedit_char_whitelist: '0123456789#' }, PSM.SINGLE_LINE);
  const num = parseInt(String(txt || '').replace(/[^0-9]/g, ''), 10);

  const detected = (num >= 1 && num <= 12) ? num : fallbackRank;
  return { rank: detected, rankCropImage };
}

async function extractKillsFromEndCard(cardBuffer, rankNum = 0) {
  const meta = await sharp(cardBuffer).metadata();
  const cw = meta.width, ch = meta.height;
  if (!cw || !ch) {
    return { playerKills: [0, 0, 0, 0], totalKills: 0, killCropImages: [], killRawReads: [] };
  }

  const zones = loadZones();
  const killZones = rankNum >= 6 ? zones.right : zones.left;

  const zoneResults = await Promise.all(killZones.map(async (zone, idx) => {
    const rect = clampExtract(cw, ch, zone.row * cw, zone.col * ch, zone.w * cw, zone.h * ch);
    const rawCropBuf = await sharp(cardBuffer).extract(rect).png().toBuffer();
    const cropFile = `rank_${rankNum}_p${idx + 1}.png`;
    await fs.promises.writeFile(path.join(croppedEndKillsDir, cropFile), rawCropBuf);

    const displayCropBuf = await makeLightDisplayCrop(rawCropBuf, 160, 80);
    const cropImage = `data:image/png;base64,${displayCropBuf.toString('base64')}`;

    const cropBuf = await sharp(rawCropBuf)
      .resize({ width: Math.max(120, Math.round(rect.width * 5)) })
      .grayscale()
      .linear(1.6, -25)
      .normalize()
      .png()
      .toBuffer();

    let raw = await runOcr(cropBuf, { tessedit_char_whitelist: '0123456789' }, PSM.SINGLE_CHAR);
    let digits = String(raw || '').replace(/[^0-9]/g, '');

    if (!digits) {
      const altBuf = await sharp(rawCropBuf)
        .resize({ width: Math.max(120, Math.round(rect.width * 5)) })
        .grayscale()
        .negate()
        .normalize()
        .png()
        .toBuffer();
      raw = await runOcr(altBuf, { tessedit_char_whitelist: '0123456789' }, PSM.SINGLE_WORD);
      digits = String(raw || '').replace(/[^0-9]/g, '');
    }

    let killVal = 0;
    if (digits) {
      const twoDigit = parseInt(digits.slice(0, 2), 10);
      if (digits.length >= 2 && twoDigit >= 0 && twoDigit <= 15) killVal = twoDigit;
      else {
        const singleDigit = parseInt(digits[0], 10);
        killVal = Number.isFinite(singleDigit) ? singleDigit : 0;
      }
    }
    return { killVal, cropImage, rawRead: digits || '-' };
  }));

  const playerKills = zoneResults.map(r => r.killVal);
  const killCropImages = zoneResults.map(r => r.cropImage);
  const killRawReads = zoneResults.map(r => r.rawRead);
  const totalKills = playerKills.reduce((sum, k) => sum + k, 0);
  return { playerKills, totalKills, killCropImages, killRawReads };
}

async function extractIgnCropsFromEndCard(cardBuffer, rankNum = 0) {
  const meta = await sharp(cardBuffer).metadata();
  const cw = meta.width, ch = meta.height;
  if (!cw || !ch) return { endPlayers: ['', '', '', ''], endIgnCrops: [] };

  const zones = loadZones();
  const ignZones = rankNum >= 6 ? zones.ignRight : zones.ignLeft;

  const results = await Promise.all(ignZones.map(async (zone) => {
    const rect = clampExtract(cw, ch, zone.row * cw, zone.col * ch, zone.w * cw, zone.h * ch);
    const rawIgnBuf = await sharp(cardBuffer).extract(rect).png().toBuffer();
    const lightIgnBuf = await makeLightDisplayCrop(rawIgnBuf, 220, 70);

    const ocrBuf = await sharp(lightIgnBuf).resize({ width: 520 }).png().toBuffer();
    const rawText = await runOcr(ocrBuf, {}, PSM.SINGLE_LINE);
    const ign = String(rawText || '')
      .replace(/\beliminations?\b/gi, '')
      .replace(/[^A-Za-z0-9_.\- ]/g, ' ')
      .trim()
      .replace(/\s+/g, ' ');

    return { ign, crop: `data:image/png;base64,${lightIgnBuf.toString('base64')}` };
  }));

  return { endPlayers: results.map(r => r.ign), endIgnCrops: results.map(r => r.crop) };
}

async function evaluateBoxesCandidate(buffer, w, h, boxes, placeTable, lobbySlots = [], opts = {}) {
  const {
    allowOcrRankOverride = true,
    skipRank11 = false,
    maxRank = 12,
    allowedRanks = null,
    ignoreRanks = null
  } = opts;
  const items = [];
  let qualityScore = 0;

  for (const box of boxes) {
    const hint = box.hintRank ?? box.fallbackRank ?? 0;
    const rect = clampExtract(w, h, box.xmin * w, box.ymin * h, (box.xmax - box.xmin) * w, (box.ymax - box.ymin) * h);
    const cardBuf = await sharp(buffer).extract(rect).png().toBuffer();
    const { rank: ocrRank, rankCropImage } = await extractRankFromCardWithLightBg(cardBuf, box.fallbackRank ?? null, hint);
    const realRank = allowOcrRankOverride ? (ocrRank || box.fallbackRank) : box.fallbackRank;

    if (!realRank || realRank < 1 || realRank > 12 || realRank > maxRank) continue;
    if (skipRank11 && realRank === 11) continue;
    if (Array.isArray(allowedRanks) && !allowedRanks.includes(realRank)) continue;
    if (ignoreRanks && ignoreRanks.has(realRank)) continue;

    const lightEndBuf = await makeLightDisplayCrop(cardBuf, 640, 220);
    const [
      { playerKills, totalKills, killCropImages, killRawReads },
      { endPlayers, endIgnCrops }
    ] = await Promise.all([
      extractKillsFromEndCard(cardBuf, realRank),
      extractIgnCropsFromEndCard(cardBuf, realRank)
    ]);

    const match = matchEndCardByAnyIgn(endPlayers, endPlayers.join(' '), lobbySlots);
    const nonEmptyIgnCount = endPlayers.filter(x => x.length >= 2).length;
    qualityScore += (match ? match.score : 0) + nonEmptyIgnCount * 2 + (ocrRank ? 3 : 0);

    items.push({
      cardBuf,
      lightEndBuf,
      rankCropImage,
      ocrRank,
      playerKills,
      totalKills,
      killCropImages,
      killRawReads,
      endOcrText: endPlayers.filter(Boolean).join(' | '),
      endPlayers,
      endIgnCrops,
      realRank,
      placementPoints: placeTable[realRank] ?? 0
    });
  }

  return { items, qualityScore };
}

async function commitItemsToPool(items, uniqueRankMap, loopTag) {
  for (const item of items) {
    const r = item.realRank;
    if (r < 1 || r > 12) continue;
    if (uniqueRankMap.has(r)) continue;

    const totalPoints = item.placementPoints + item.totalKills;
    const cropFileName = `end_rank_${r}.png`;
    await fs.promises.writeFile(path.join(croppedEndDir, cropFileName), item.cardBuf);

    uniqueRankMap.set(r, {
      rank: r,
      ocrRank: item.ocrRank,
      rankCropImage: item.rankCropImage,
      rightLoopUsed: loopTag,
      matchedSlot: null,
      teamName: null,
      matchScore: 0,
      ignHits: 0,
      identifier: `Rank #${r}`,
      kills: item.totalKills,
      playerKills: item.playerKills,
      killCropImages: item.killCropImages,
      killRawReads: item.killRawReads,
      endIgnCrops: item.endIgnCrops,
      endOcrText: item.endOcrText,
      endPlayers: item.endPlayers,
      placementPoints: item.placementPoints,
      killPoints: item.totalKills,
      totalPoints,
      playerStats: item.playerKills.map((k, i) => ({ ign: item.endPlayers[i] || `Player ${i + 1}`, kills: k })),
      croppedEndImage: `data:image/png;base64,${item.lightEndBuf.toString('base64')}`,
      rawCroppedEndImage: `data:image/png;base64,${item.cardBuf.toString('base64')}`,
      endImageUrl: `/cropped_end_ranks/${cropFileName}?t=${Date.now()}`
    });
  }
}

async function extractEndFilesSeparate(file1, file2, placeTable, lobbySlots = []) {
  const uniqueRankMap = new Map();
  const zones = loadZones();

  if (file1?.buffer) {
    await fs.promises.writeFile(path.join(debugEndDir, 'primary.png'), file1.buffer).catch(() => {});
    const meta1 = await sharp(file1.buffer).metadata();
    if (meta1.width && meta1.height) {
      console.log('[END_SS_1ST] Running endLeftLoop + endRightLoopA');

      const leftEval = await evaluateBoxesCandidate(
        file1.buffer,
        meta1.width,
        meta1.height,
        zones.endLeft,
        placeTable,
        lobbySlots,
        {
          allowOcrRankOverride: true,
          skipRank11: true,
          maxRank: 10,
          ignoreRanks: uniqueRankMap
        }
      );
      await commitItemsToPool(leftEval.items, uniqueRankMap, '1ST_LEFT_LOOP');

      const rightAEval = await evaluateBoxesCandidate(
        file1.buffer,
        meta1.width,
        meta1.height,
        zones.endRightLoopA,
        placeTable,
        lobbySlots,
        {
          allowOcrRankOverride: true,
          skipRank11: true,
          maxRank: 10,
          ignoreRanks: uniqueRankMap
        }
      );
      await commitItemsToPool(rightAEval.items, uniqueRankMap, '1ST_RIGHT_LOOP_A');

      console.log('[END_SS_1ST] after_ranks=', Array.from(uniqueRankMap.keys()).sort((a, b) => a - b));
    }
  }

  if (file2?.buffer) {
    await fs.promises.writeFile(path.join(debugEndDir, 'overflow.png'), file2.buffer).catch(() => {});
    const meta2 = await sharp(file2.buffer).metadata();
    if (meta2.width && meta2.height) {
      console.log('[END_SS_2ND] Running endRightLoopB | before_ranks=', Array.from(uniqueRankMap.keys()).sort((a, b) => a - b));

      const rightBEval = await evaluateBoxesCandidate(
        file2.buffer,
        meta2.width,
        meta2.height,
        zones.endRightLoopB,
        placeTable,
        lobbySlots,
        {
          allowOcrRankOverride: true,
          skipRank11: false,
          maxRank: 12,
          ignoreRanks: uniqueRankMap
        }
      );
      await commitItemsToPool(rightBEval.items, uniqueRankMap, '2ND_RIGHT_LOOP_B');

      // Fallback ONLY on 2nd SS: badge-first check + strict skip if already present
      const fallbackBoxes = Array.isArray(zones.endRightBottom) ? zones.endRightBottom : [];
      for (const box of fallbackBoxes) {
        const boxRank = box.fallbackRank ?? box.hintRank;
        if (boxRank !== 11 && boxRank !== 12) continue;

        const rect = clampExtract(
          meta2.width,
          meta2.height,
          box.xmin * meta2.width,
          box.ymin * meta2.height,
          (box.xmax - box.xmin) * meta2.width,
          (box.ymax - box.ymin) * meta2.height
        );
        const cardBuf = await sharp(file2.buffer).extract(rect).png().toBuffer();
        const { rank: badgeRank, rankCropImage } = await extractRankFromCardWithLightBg(cardBuf, null, boxRank);

        if (badgeRank !== null) {
          if (badgeRank <= 10 || uniqueRankMap.has(badgeRank)) {
            console.log(`[END_SS_2ND_FB] ignored badgeRank=${badgeRank} (already present or <=10)`);
            continue;
          }
          if (badgeRank !== 11 && badgeRank !== 12) continue;
        } else {
          if (uniqueRankMap.has(boxRank)) continue;
          if (boxRank === 11 && !uniqueRankMap.has(10)) continue;
          if (boxRank === 12 && !uniqueRankMap.has(11)) continue;
        }

        const resolvedRank = badgeRank ?? boxRank;
        if (uniqueRankMap.has(resolvedRank)) continue;

        const lightEndBuf = await makeLightDisplayCrop(cardBuf, 640, 220);
        const [
          { playerKills, totalKills, killCropImages, killRawReads },
          { endPlayers, endIgnCrops }
        ] = await Promise.all([
          extractKillsFromEndCard(cardBuf, resolvedRank),
          extractIgnCropsFromEndCard(cardBuf, resolvedRank)
        ]);

        await commitItemsToPool([{
          cardBuf,
          lightEndBuf,
          rankCropImage,
          ocrRank: badgeRank,
          playerKills,
          totalKills,
          killCropImages,
          killRawReads,
          endOcrText: endPlayers.filter(Boolean).join(' | '),
          endPlayers,
          endIgnCrops,
          realRank: resolvedRank,
          placementPoints: placeTable[resolvedRank] ?? 0
        }], uniqueRankMap, '2ND_BOTTOM_FALLBACK');
      }

      console.log('[END_SS_2ND] after_ranks=', Array.from(uniqueRankMap.keys()).sort((a, b) => a - b));
    }
  }

  console.log('[END_SS] final_ranks=', Array.from(uniqueRankMap.keys()).sort((a, b) => a - b));
  return Array.from(uniqueRankMap.values()).sort((a, b) => a.rank - b.rank);
}

function getPlaceTable(preset) {
  const ffPlace = { 1: 12, 2: 9, 3: 8, 4: 7, 5: 6, 6: 5, 7: 4, 8: 3, 9: 2, 10: 1, 11: 0, 12: 0 };
  const bgmiPlace = { 1: 10, 2: 6, 3: 5, 4: 4, 5: 3, 6: 2, 7: 1, 8: 1, 9: 0, 10: 0, 11: 0, 12: 0 };
  return preset === 'bgmi' ? bgmiPlace : ffPlace;
}

function parseLobbySlotsBody(raw) {
  if (!raw) return [];
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

app.post(
  '/api/extract-result',
  upload.fields([
    { name: 'resultImage1', maxCount: 1 },
    { name: 'resultImage2', maxCount: 1 }
  ]),
  async (req, res) => {
    try {
      const file1 = req.files?.resultImage1?.[0] || null;
      const file2 = req.files?.resultImage2?.[0] || null;
      if (!file1) return res.status(400).json({ error: 'Upload 1st End Screenshot (resultImage1)' });

      const preset = String(req.body?.preset || 'ff').toLowerCase();
      const placeTable = getPlaceTable(preset);
      const lobbySlots = parseLobbySlotsBody(req.body?.lobbySlots || req.body?.lobbyData);

      const extracted = await extractEndFilesSeparate(file1, file2, placeTable, lobbySlots);
      const finalResults = autoMatchSlotsToResults(lobbySlots, extracted);
      res.json({ success: true, data: finalResults });
    } catch (err) {
      console.error('RESULT_ERR:', err.message);
      res.status(500).json({ error: err.message });
    }
  }
);

app.post('/api/extract-all', upload.array('allImages', 6), async (req, res) => {
  try {
    if (!req.files || req.files.length === 0) return res.status(400).json({ error: 'Upload lobby + result screenshots ek saath' });
    const preset = String(req.body?.preset || 'ff').toLowerCase();
    const placeTable = getPlaceTable(preset);

    const lobbyFiles = [];
    const endFiles = [];
    const lobbySlots = [];

    for (const file of req.files) {
      const testBuf = await sharp(file.buffer).resize({ width: 800 }).grayscale().png().toBuffer();
      const testText = await runOcr(testBuf, {}, PSM.AUTO);
      if (/elimination/i.test(testText)) endFiles.push(file);
      else lobbyFiles.push(file);
    }

    if (lobbyFiles.length > 0) {
      const built = await buildCroppedSlotsFromFiles(lobbyFiles);
      lobbySlots.push(...built);
    }

    const file1 = endFiles[0] || null;
    const file2 = endFiles[1] || null;
    const extracted = await extractEndFilesSeparate(file1, file2, placeTable, lobbySlots);
    const finalResults = autoMatchSlotsToResults(lobbySlots, extracted);
    res.json({ success: true, lobby: lobbySlots, data: finalResults });
  } catch (err) {
    console.error('ALL_ERR:', err.message);
    res.status(500).json({ error: err.message });
  }
});

app.use((err, req, res, next) => {
  if (err && err.name === 'MulterError') {
    return res.status(400).json({ success: false, error: `${err.code}: ${err.message}` });
  }
  next(err);
});

app.use('/api', (req, res) => {
  res.status(404).json({ error: `API route not found: ${req.method} ${req.originalUrl}` });
});

const parsedPort = Number.parseInt(process.env.PORT, 10);
const PORT = Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 3000;
app.listen(PORT, '0.0.0.0', () => {
  console.log(`🚀 Server live at ${PORT} | Live Tuner: http://localhost:${PORT}/debug-zones ✅`);
});
