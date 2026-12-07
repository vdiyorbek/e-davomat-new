/**
 * Yuz tanish ishchisi (alohida jarayon): ota-ona yuborgan rasm bilan o‘quvchi rasmini solishtirish uchun.
 * Algoritm: YuNet (yuzni topish + 5 nuqta) → nuqtalar bo‘yicha 112×112 ga tekislash → ArcFace R50 (512 o‘lchamli iz) →
 * kosinus o‘xshashligi. Hisob ONNX Runtime (WebAssembly) bilan serverning o‘zida bajariladi: hech qanday rasm tashqi
 * xizmatga yuborilmaydi. Asosiy API jarayonini yuklamaslik uchun `child_process.fork` bilan ishga tushadi va
 * 5 daqiqa ishsiz qolsa o‘zi to‘xtaydi.
 *
 * Xabarlar (IPC, serialization: 'advanced'):
 *   { id, type: 'embed', image: Buffer }                               → { id, ok, faces, many, embedding?, score?, size? }
 *   { id, type: 'compare', probe: number[], items: [{ id, embedding }] } → { id, ok, sims: [{ id, sim }] }
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const IDLE_MS = 5 * 60 * 1000;
const DET_SIZE = 640;
const DET_SCORE = 0.6;
const DET_NMS = 0.3;
// ArcFace/SFace uchun standart 112×112 shablon: o‘ng ko‘z, chap ko‘z, burun, o‘ng va chap lab burchagi.
const TEMPLATE = [
  [38.2946, 51.6963],
  [73.5318, 51.5014],
  [56.0252, 71.7366],
  [41.5493, 92.3655],
  [70.7299, 92.2041],
];

/**
 * Yuz «izi» modeli: InsightFace `w600k_r50` (ArcFace R50, 512 o‘lchamli, kirish 112×112 RGB, (x−127.5)/127.5).
 * Litsenziya: faqat notijorat tadqiqot — tijoriy foydalanishdan oldin InsightFace bilan kelishuv kerak.
 * Fayl loyihada YO‘Q: `assets/face-models/w600k_r50.onnx` ga qo‘lda qo‘yiladi (README ga qarang).
 */
const RECOGNIZER = { file: 'w600k_r50.onnx', mean: 127.5, scale: 1 / 127.5 };

let ort = null;
let detector = null;
let arcface = null;
let loading = null;
let idle = null;

function touch() {
  clearTimeout(idle);
  idle = setTimeout(() => process.exit(0), IDLE_MS);
}

function modelDir() {
  return process.env.FACE_MODELS_DIR || path.join(process.cwd(), 'assets', 'face-models');
}

const sessionOptions = { executionProviders: ['wasm'], logSeverityLevel: 3 };

async function load() {
  if (detector) return;
  if (!loading) {
    loading = (async () => {
      ort = require('onnxruntime-web');
      ort.env.wasm.numThreads = 2;
      ort.env.logLevel = 'error';
      detector = await ort.InferenceSession.create(fs.readFileSync(path.join(modelDir(), 'yunet.onnx')), sessionOptions);
    })();
  }
  await loading;
}

async function recognizer() {
  await load();
  if (!arcface) {
    const file = path.join(modelDir(), RECOGNIZER.file);
    if (!fs.existsSync(file)) throw new Error(`Model fayli topilmadi: assets/face-models/${RECOGNIZER.file}`);
    arcface = await ort.InferenceSession.create(fs.readFileSync(file), sessionOptions);
  }
  return { session: arcface, spec: RECOGNIZER };
}

/** Rasmni RGB piksellarga ochadi (kichkina tomoni 1280 dan oshmaydi). */
async function decode(buffer) {
  const sharp = require('sharp');
  const { data, info } = await sharp(buffer, { failOn: 'error' })
    .rotate()
    .resize({ width: 1280, height: 1280, fit: 'inside', withoutEnlargement: true })
    .removeAlpha()
    .toColourspace('srgb')
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

function iou(a, b) {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w);
  const y2 = Math.min(a.y + a.h, b.y + b.h);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  return inter / (a.w * a.h + b.w * b.h - inter || 1);
}

/** YuNet: yuzlar (quti, 5 nuqta, ball). Rasm 640×640 ga (nisbat saqlanib, chetga nol qo‘shib) joylanadi. */
async function detect(image) {
  await load();
  const scale = Math.min(DET_SIZE / image.width, DET_SIZE / image.height);
  const w = Math.max(1, Math.round(image.width * scale));
  const h = Math.max(1, Math.round(image.height * scale));
  const sharp = require('sharp');
  const resized = await sharp(image.data, { raw: { width: image.width, height: image.height, channels: 3 } })
    .resize(w, h, { kernel: 'linear' })
    .raw()
    .toBuffer();
  // NCHW, BGR, 0..255
  const input = new Float32Array(3 * DET_SIZE * DET_SIZE);
  const plane = DET_SIZE * DET_SIZE;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const src = (y * w + x) * 3;
      const dst = y * DET_SIZE + x;
      input[dst] = resized[src + 2];
      input[plane + dst] = resized[src + 1];
      input[2 * plane + dst] = resized[src];
    }
  }
  const out = await detector.run({ [detector.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, DET_SIZE, DET_SIZE]) });
  const candidates = [];
  for (const stride of [8, 16, 32]) {
    const cls = out[`cls_${stride}`].data;
    const obj = out[`obj_${stride}`].data;
    const bbox = out[`bbox_${stride}`].data;
    const kps = out[`kps_${stride}`].data;
    const cols = DET_SIZE / stride;
    const rows = DET_SIZE / stride;
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        const idx = r * cols + c;
        const score = Math.sqrt(Math.min(1, Math.max(0, cls[idx])) * Math.min(1, Math.max(0, obj[idx])));
        if (score < DET_SCORE) continue;
        const cx = (c + bbox[idx * 4]) * stride;
        const cy = (r + bbox[idx * 4 + 1]) * stride;
        const bw = Math.exp(bbox[idx * 4 + 2]) * stride;
        const bh = Math.exp(bbox[idx * 4 + 3]) * stride;
        const points = [];
        for (let n = 0; n < 5; n += 1) {
          points.push([((kps[idx * 10 + 2 * n] + c) * stride) / scale, ((kps[idx * 10 + 2 * n + 1] + r) * stride) / scale]);
        }
        candidates.push({ x: (cx - bw / 2) / scale, y: (cy - bh / 2) / scale, w: bw / scale, h: bh / scale, score, points });
      }
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  const kept = [];
  for (const item of candidates) {
    if (kept.every((other) => iou(item, other) < DET_NMS)) kept.push(item);
    if (kept.length >= 6) break;
  }
  return kept;
}

/** 5 nuqtani 112×112 shablonga o‘xshashlik almashtirishi (masshtab, burilish, siljish) bilan keltiradi. */
function similarity(points) {
  const n = 5;
  let px = 0, py = 0, qx = 0, qy = 0;
  for (let i = 0; i < n; i += 1) {
    px += points[i][0]; py += points[i][1]; qx += TEMPLATE[i][0]; qy += TEMPLATE[i][1];
  }
  px /= n; py /= n; qx /= n; qy /= n;
  let denom = 0, a = 0, b = 0;
  for (let i = 0; i < n; i += 1) {
    const x = points[i][0] - px;
    const y = points[i][1] - py;
    const u = TEMPLATE[i][0] - qx;
    const v = TEMPLATE[i][1] - qy;
    denom += x * x + y * y;
    a += x * u + y * v;
    b += x * v - y * u;
  }
  a /= denom;
  b /= denom;
  // [u v] = [[a -b],[b a]] [x y] + t
  return { a, b, tx: qx - (a * px - b * py), ty: qy - (b * px + a * py) };
}

/** Tekislangan 112×112 yuz (RGB, bilinear). */
function alignCrop(image, points) {
  const { a, b, tx, ty } = similarity(points);
  const det = a * a + b * b;
  const out = new Float32Array(3 * 112 * 112);
  const plane = 112 * 112;
  for (let y = 0; y < 112; y += 1) {
    for (let x = 0; x < 112; x += 1) {
      const dx = x - tx;
      const dy = y - ty;
      // teskari almashtirish
      const sx = (a * dx + b * dy) / det;
      const sy = (-b * dx + a * dy) / det;
      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const fx = sx - x0;
      const fy = sy - y0;
      for (let ch = 0; ch < 3; ch += 1) {
        const sample = (xx, yy) => {
          if (xx < 0 || yy < 0 || xx >= image.width || yy >= image.height) return 0;
          return image.data[(yy * image.width + xx) * 3 + ch];
        };
        const value =
          sample(x0, y0) * (1 - fx) * (1 - fy) +
          sample(x0 + 1, y0) * fx * (1 - fy) +
          sample(x0, y0 + 1) * (1 - fx) * fy +
          sample(x0 + 1, y0 + 1) * fx * fy;
        out[ch * plane + y * 112 + x] = value; // RGB, 0..255
      }
    }
  }
  return out;
}

async function embedFace(image, face) {
  const { session, spec } = await recognizer();
  const input = alignCrop(image, face.points);
  if (spec.mean !== 0 || spec.scale !== 1) {
    for (let i = 0; i < input.length; i += 1) input[i] = (input[i] - spec.mean) * spec.scale;
  }
  const out = await session.run({ [session.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, 112, 112]) });
  const raw = Array.from(out[session.outputNames[0]].data);
  const norm = Math.sqrt(raw.reduce((sum, value) => sum + value * value, 0)) || 1;
  return raw.map((value) => value / norm);
}

async function embed(message) {
  const image = await decode(Buffer.from(message.image));
  const faces = (await detect(image)).sort((a, b) => b.w * b.h - a.w * a.h);
  const top = faces[0];
  return {
    ok: true,
    faces: faces.length,
    // Ikkinchi yuz birinchisining katta qismini egallasa — rasmda bir nechta odam.
    many: faces.length > 1 && faces[1].w * faces[1].h >= top.w * top.h * 0.4,
    embedding: top ? await embedFace(image, top) : undefined,
    score: top ? top.score : undefined,
    size: top ? Math.min(top.w, top.h) : undefined,
  };
}

/** Kosinus o‘xshashligi (0..1; manfiy qiymat 0 ga tenglanadi). */
function compare(message) {
  return {
    ok: true,
    sims: message.items.map((item) => {
      let dot = 0;
      for (let i = 0; i < message.probe.length; i += 1) dot += message.probe[i] * item.embedding[i];
      return { id: item.id, sim: Math.max(0, Math.min(1, dot)) };
    }),
  };
}

process.on('message', async (message) => {
  touch();
  try {
    const reply = message.type === 'embed' ? await embed(message) : compare(message);
    process.send({ id: message.id, ...reply });
  } catch (error) {
    process.send({ id: message.id, ok: false, error: String(error && error.message ? error.message : error) });
  }
});

process.on('disconnect', () => process.exit(0));
touch();
if (process.send) process.send({ ready: true });
