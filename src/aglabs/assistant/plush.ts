// AG LABS: Pelúcia rendering, ported from bloub (MIT,
// github.com/NorbertBodziony/bloub, src/plush/tint.ts and slices.ts).
//
// A plush body is a grey felt photo per shape (public/aglabs/plush),
// tinted by an SVG feComponentTransfer whose tables are bloub's tint ramp:
// the same colors as bloub's canvas tint, with nothing to repaint or encode
// when the color changes. The eyes are a felt pad laid on each eye capsule
// in slices, never stretched (stretched felt streaks).
import { PAD_K } from "./avatar-data";

export const PLUSH_BASE = "/aglabs/plush";

/** Median grey of a body: the requested color lands on it (bloub GRIS). */
const GREY = 0.55;
/** bloub's fitted curve: gamma deepens the fibre gaps, sheen lifts the lit fibres. */
const TINT = { gamma: 0.6, sheen: 0.08 };

const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const srgb = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);

/** For each grey 0..255, the RGB it becomes for `hex`. Pure. */
export function tintRamp(hex: string): Uint8ClampedArray {
  const n = Number.parseInt(hex.slice(1), 16);
  const ink = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => lin(c / 255));
  const mid = lin(GREY);
  const out = new Uint8ClampedArray(256 * 3);
  for (let g = 0; g < 256; g++) {
    const k = (lin(g / 255) / mid) ** TINT.gamma;
    const lift = TINT.sheen * Math.max(0, (g / 255 - GREY) / (1 - GREY)) ** 2;
    for (let c = 0; c < 3; c++) {
      const v = Math.min(1, ink[c] * k);
      out[g * 3 + c] = Math.round(srgb(v + (1 - v) * lift) * 255);
    }
  }
  return out;
}

// Bodies are tinted by the SVG filter built from tintTable: a color change
// swaps a few numbers, never reloads or repaints an image. The grey bodies
// and the pads are fetched once and shared by every avatar.

/** Points of the transfer table: the ramp is smooth, 32 straight runs follow it closely. */
const TABLE_POINTS = 33;
const tables = new Map<string, { r: string; g: string; b: string }>();

/** feFuncR/G/B tableValues that turn a grey body into `hex` (the ramp, sampled). */
export function tintTable(hex: string): { r: string; g: string; b: string } {
  const key = hex.toLowerCase();
  const hit = tables.get(key);
  if (hit) return hit;
  const ramp = tintRamp(key);
  const cols: [string[], string[], string[]] = [[], [], []];
  for (let i = 0; i < TABLE_POINTS; i++) {
    const g = Math.round((i / (TABLE_POINTS - 1)) * 255);
    for (let c = 0; c < 3; c++) cols[c].push((ramp[g * 3 + c] / 255).toFixed(4).replace(/0+$/, "").replace(/\.$/, ""));
  }
  const out = { r: cols[0].join(" "), g: cols[1].join(" "), b: cols[2].join(" ") };
  if (tables.size >= 64) tables.delete(tables.keys().next().value as string);
  tables.set(key, out);
  return out;
}

export const bodyUrl = (file: string) => `${PLUSH_BASE}/${file}.webp`;
export const padUrl = (axis: "x" | "y") => `${PLUSH_BASE}/pad-${axis}.webp`;

const ready = new Set<string>();
const failed = new Set<string>();
const loading = new Map<string, Promise<void>>();
const listeners = new Set<() => void>();

/** Called whenever an image finishes loading or fails to decode. */
export function subscribePlush(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

function fetchImage(url: string): Promise<void> {
  const hit = loading.get(url);
  if (hit) return hit;
  const img = new Image();
  img.decoding = "async";
  img.src = url;
  const pending = img
    .decode()
    .then(() => {
      ready.add(url);
      failed.delete(url);
      for (const cb of listeners) cb();
    })
    .catch(() => {
      // Not cached: the next avatar tries again.
      loading.delete(url);
      failed.add(url);
      for (const cb of listeners) cb();
      throw new Error(`plush: missing ${url}`);
    });
  loading.set(url, pending);
  return pending;
}

function plushUrls(file: string) {
  return [bodyUrl(file), padUrl("x"), padUrl("y")];
}

export function plushStatus(file: string): "loading" | "ready" | "failed" {
  const urls = plushUrls(file);
  if (urls.every((url) => ready.has(url))) return "ready";
  return urls.some((url) => failed.has(url)) ? "failed" : "loading";
}

/** Fetches and decodes a body and the pads. Browser only. */
export function loadPlush(file: string): Promise<void> {
  return Promise.all(plushUrls(file).map(fetchImage)).then(() => undefined);
}

export interface PadPiece {
  src: "x" | "y";
  x: number;
  y: number;
  w: number;
  h: number;
  viewBox: string;
}

/** One straight section, in short sides (bloub BARRE). */
const BAR = 0.5;
/** Beyond this many sections per side they stretch instead (bloub BARRES). */
const BARS = 3;

/** Pieces of the felt pad laid on a capsule `w` x `h`, centred at 0 (bloub padPieces). */
export function padPieces(w: number, h: number): PadPiece[] {
  const short = Math.min(w, h);
  const alongX = w >= h;
  const e = (Math.max(w, h) - short) / 2;
  const [Sa, Sb] = alongX ? [PAD_K.w * short, PAD_K.h * short] : [PAD_K.h * short, PAD_K.w * short];
  const L = BAR * short;
  const T = Sa + 2 * L;
  const piece = (a0: number, a1: number, i0: number, i1: number): PadPiece =>
    alongX
      ? { src: "x", x: a0, y: -Sb / 2, w: a1 - a0, h: Sb, viewBox: `${i0 / T} 0 ${(i1 - i0) / T} 1` }
      : { src: "y", x: -Sb / 2, y: a0, w: Sb, h: a1 - a0, viewBox: `0 ${i0 / T} 1 ${(i1 - i0) / T}` };
  const out: PadPiece[] = [];
  const pair = (a0: number, a1: number, i0: number, i1: number) => {
    out.push(piece(a0, a1, i0, i1));
    out.push(piece(-a1, -a0, T - i1, T - i0));
  };
  const P = Math.max(L, e / BARS);
  if (P === L) pair(-e - Sa / 2, Math.min(-e + L, 0), 0, Sa / 2 + Math.min(e, L));
  else pair(-e - Sa / 2, -e, 0, Sa / 2);
  for (let k = P === L ? 1 : 0; k * P < e - 1e-9 * short; k++) {
    const a0 = -e + k * P;
    const a1 = Math.min(a0 + P, 0);
    const i0 = Sa / 2 + (k % 2) * L;
    pair(a0, a1, i0, i0 + ((a1 - a0) / P) * L);
  }
  return out;
}
