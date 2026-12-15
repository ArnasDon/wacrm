"use client";

// src/v3/dashboard/funnel-hero.tsx
// "Message flow": stage list + animated glass funnel (canvas) + goal ring + live ticker
// + next-best-action strip. Canvas is ported 1:1 from the approved prototype.

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import type { DashboardV3Data } from "./dashboard-types";
import { inr } from "./dashboard-types";
import { SampleChip } from "./bits";
import { goalChip, type GoalInfo } from "./goal";
import type { GoalMetric } from "./prefs";

const COLORS = ["#1FB866", "#14B8A6", "#3AA0E0", "#8B7BE0", "#E3A21A", "#E8774B"];
const NAMES = ["Sent", "Delivered", "Read", "Replied", "Leads", "Won"];
const RING_C = 364.4;

function useReducedMotion() {
  const [r, setR] = useState(false);
  useEffect(() => {
    const m = window.matchMedia("(prefers-reduced-motion: reduce)");
    setR(m.matches);
    const f = () => setR(m.matches);
    m.addEventListener("change", f);
    return () => m.removeEventListener("change", f);
  }, []);
  return r;
}

/** 0 -> target ease-out. Re-runs when target changes. */
function useEased(target: number, ms: number, reduce: boolean) {
  const [v, setV] = useState(reduce ? target : 0);
  const from = useRef(0);
  useEffect(() => {
    if (reduce) { setV(target); from.current = target; return; }
    const start = from.current;
    const t0 = performance.now();
    let raf = 0;
    const tick = (t: number) => {
      const p = Math.min((t - t0) / ms, 1), e = 1 - Math.pow(1 - p, 3);
      const cur = start + (target - start) * e;
      setV(cur); from.current = cur;
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, ms, reduce]);
  return v;
}

interface Props {
  data: DashboardV3Data;
  goal: GoalInfo | null;
  goalMetric: GoalMetric;
  onSetGoal: () => void;
}

export function FunnelHero({ data, goal, goalMetric, onSetGoal }: Props) {
  const reduce = useReducedMotion();
  const [mode, setMode] = useState<"count" | "rate">("count");
  const [tick, setTick] = useState(0);
  const hotRef = useRef(-1);
  const cvRef = useRef<HTMLCanvasElement>(null);
  const ringSvgRef = useRef<SVGSVGElement>(null);
  const frameRef = useRef<() => void>(() => {});

  const vals = useMemo(() => {
    const f = data.funnel;
    return [f.sent, f.delivered, f.read, f.replied, f.leads, f.won];
  }, [data.funnel]);

  const intro = useEased(1, 1100, reduce); // stage numbers count up once

  // ring
  const ringPct = useEased(goal ? Math.min(goal.pct, 1) : 0, 1500, reduce);
  const ringShown = useEased(goal ? goal.pct : 0, 1500, reduce);

  // ticker rotation
  useEffect(() => {
    if (reduce || data.ticker.length < 2) return;
    const t = setInterval(() => setTick((n) => n + 1), 3600);
    return () => clearInterval(t);
  }, [reduce, data.ticker.length]);
  const tk = data.ticker[tick % Math.max(1, data.ticker.length)];

  // ── canvas funnel ──
  useEffect(() => {
    const cv = cvRef.current;
    if (!cv) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    const S = vals.map((v, i) => [NAMES[i], Math.max(1, v), COLORS[i]] as const);
    const SPEED = 0.3;
    let W = 0, H = 0;
    const size = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const r = cv.getBoundingClientRect();
      W = r.width; H = r.height;
      cv.width = Math.max(1, W * dpr); cv.height = Math.max(1, H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    size();
    const TOP = 26, BOT = () => H - 34, CX = () => W * 0.46;
    const halfW = (t: number) => { const maxW = Math.min(W * 0.4, 150), neck = 11; return neck + (maxW - neck) * Math.pow(1 - t, 2.1); };
    const yAt = (t: number) => TOP + t * (BOT() - TOP);
    const ry = (t: number) => Math.max(3, halfW(t) * 0.15);
    const surv = S.map((s) => Math.log(s[1]) / Math.log(S[0][1] > 1 ? S[0][1] : 2));
    interface P { t: number; ph: number; rad: number; sp: number; sw: number; cut: number; r: number; a: number }
    const N = 100, parts: P[] = [], carriers: { u: number }[] = [];
    const spawn = (p: P, fresh: boolean) => {
      p.t = fresh ? Math.random() * 0.06 : 0;
      p.ph = Math.random() * 6.28; p.rad = 0.25 + Math.random() * 0.7;
      p.sp = 0.00032 + Math.random() * 0.0004; p.sw = 5 + Math.random() * 3;
      const roll = Math.random(); let cut = S.length - 1;
      for (let i = 1; i < S.length; i++) { if (roll > surv[i]) { cut = i - 1; break; } }
      p.cut = (cut + 1) / S.length; p.r = 1.3 + Math.random() * 1.8; p.a = 0.55 + Math.random() * 0.45;
    };
    for (let i = 0; i < N; i++) { const p = {} as P; spawn(p, false); p.t = Math.random() * p.cut; parts.push(p); }
    const tierOf = (t: number) => Math.min(S.length - 1, Math.floor(t * S.length));

    const shape = () => {
      const hot = hotRef.current;
      for (let i = 0; i < S.length; i++) {
        const a = i / S.length, b = (i + 1) / S.length;
        ctx.beginPath(); ctx.moveTo(CX() - halfW(a), yAt(a)); ctx.lineTo(CX() + halfW(a), yAt(a));
        for (let k = 1; k <= 8; k++) { const t = a + (b - a) * k / 8; ctx.lineTo(CX() + halfW(t), yAt(t)); }
        for (let k = 8; k >= 0; k--) { const t = a + (b - a) * k / 8; ctx.lineTo(CX() - halfW(t), yAt(t)); }
        ctx.closePath(); ctx.fillStyle = S[i][2] + (hot === i ? "55" : (hot >= 0 ? "0C" : "18")); ctx.fill();
      }
      for (let i = 0; i <= S.length; i++) {
        const t = i / S.length, y = yAt(t), w = halfW(t);
        ctx.beginPath(); ctx.ellipse(CX(), y, w, ry(t), 0, 0, Math.PI * 2);
        ctx.strokeStyle = i === 0 ? "rgba(0,128,105,.55)" : "rgba(0,128,105,.22)"; ctx.lineWidth = i === 0 ? 1.4 : 1; ctx.stroke();
      }
      ctx.strokeStyle = "rgba(0,128,105,.45)"; ctx.lineWidth = 1.4; ctx.beginPath();
      for (let k = 0; k <= 40; k++) { const t = k / 40; if (k) ctx.lineTo(CX() - halfW(t), yAt(t)); else ctx.moveTo(CX() - halfW(t), yAt(t)); }
      for (let k = 0; k <= 40; k++) { const t = k / 40; if (k) ctx.lineTo(CX() + halfW(t), yAt(t)); else ctx.moveTo(CX() + halfW(t), yAt(t)); }
      ctx.stroke();
    };
    const pool = (time: number) => {
      const y = BOT() + 6, g = ctx.createRadialGradient(CX(), y, 0, CX(), y, 58);
      const pl = 0.5 + 0.12 * Math.sin(time * 0.0018);
      g.addColorStop(0, `rgba(31,184,102,${pl})`); g.addColorStop(1, "rgba(31,184,102,0)");
      ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(CX(), y, 58, 18, 0, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.ellipse(CX(), y, 22, 6, 0, 0, Math.PI * 2); ctx.strokeStyle = "rgba(0,128,105,.6)"; ctx.lineWidth = 1.3; ctx.stroke();
    };
    const L = () => ({ x0: CX() + 24, y0: BOT() + 6, cx: W * 0.66, cy: BOT() + 14, x1: W - 2, y1: H * 0.42 });
    const bez = (l: ReturnType<typeof L>, u: number): [number, number] => {
      const a = (1 - u) * (1 - u), b = 2 * (1 - u) * u, c = u * u;
      return [a * l.x0 + b * l.cx + c * l.x1, a * l.y0 + b * l.cy + c * l.y1];
    };
    const pulse = () => {
      const s = ringSvgRef.current; if (!s) return;
      s.classList.remove("pulse"); void s.getBoundingClientRect(); s.classList.add("pulse");
    };
    const link = (time: number, dt: number) => {
      const l = L();
      ctx.save(); ctx.setLineDash([6, 6]); ctx.lineDashOffset = -time * 0.012; ctx.strokeStyle = "rgba(0,128,105,.55)"; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(l.x0, l.y0); ctx.quadraticCurveTo(l.cx, l.cy, l.x1, l.y1); ctx.stroke(); ctx.restore();
      for (let i = carriers.length - 1; i >= 0; i--) {
        const c = carriers[i]; c.u += dt / 2600;
        if (c.u >= 1) { carriers.splice(i, 1); pulse(); continue; }
        const [x, y] = bez(l, c.u);
        ctx.fillStyle = "rgba(31,184,102,.25)"; ctx.beginPath(); ctx.arc(x, y, 7, 0, 6.28); ctx.fill();
        ctx.fillStyle = "#1FB866"; ctx.beginPath(); ctx.arc(x, y, 3.2, 0, 6.28); ctx.fill();
      }
    };
    let time = 0, last = 0, vis = true, raf = 0;
    const frame = (dt = 0) => {
      if (W < 2) return;
      ctx.clearRect(0, 0, W, H); shape();
      const hot = hotRef.current;
      const items: { x: number; y: number; d: number; p: P; f: number }[] = [];
      for (const p of parts) {
        if (!reduce) p.t += p.sp * dt * SPEED;
        if (p.t >= p.cut) { if (p.cut >= 0.999 && carriers.length < 3 && Math.random() < 0.35) carriers.push({ u: 0 }); spawn(p, true); continue; }
        const ang = p.ph + p.t * p.sw + time * 0.0006, w = halfW(p.t) * p.rad, depth = Math.cos(ang);
        items.push({
          x: CX() + Math.sin(ang) * w, y: yAt(p.t) + depth * ry(p.t) * p.rad, d: depth, p,
          f: (p.t > p.cut - 0.05 ? Math.max(0, (p.cut - p.t) / 0.05) : 1) * (hot >= 0 && tierOf(p.t) !== hot ? 0.25 : 1),
        });
      }
      items.sort((a, b) => a.d - b.d);
      for (const it of items) {
        const s = it.p.r * (0.75 + 0.25 * (it.d + 1) / 2 * 1.4);
        ctx.globalAlpha = it.p.a * it.f * (0.55 + 0.45 * (it.d + 1) / 2); ctx.fillStyle = S[tierOf(it.p.t)][2];
        ctx.beginPath(); ctx.arc(it.x, it.y, s, 0, 6.28); ctx.fill();
      }
      ctx.globalAlpha = 1; pool(time); link(time, dt);
    };
    frameRef.current = () => frame(0);
    const loop = (t: number) => { const dt = Math.min(t - (last || t), 50); last = t; time = t; frame(dt); raf = requestAnimationFrame(loop); };
    const start = () => { if (!raf && vis && !document.hidden && !reduce) { last = 0; raf = requestAnimationFrame(loop); } };
    const stop = () => { cancelAnimationFrame(raf); raf = 0; };
    const onResize = () => { size(); if (reduce) frame(0); };
    window.addEventListener("resize", onResize);
    const io = new IntersectionObserver((e) => { vis = e[0].isIntersecting; if (vis) { size(); start(); } else stop(); });
    io.observe(cv);
    const onVis = () => (document.hidden ? stop() : start());
    document.addEventListener("visibilitychange", onVis);
    frame(0); start();
    return () => {
      stop(); io.disconnect();
      window.removeEventListener("resize", onResize);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [vals, reduce]);

  const hover = (i: number) => { hotRef.current = i; if (reduce) frameRef.current(); };

  const ringOffset = RING_C * (1 - ringPct);

  return (
    <>
      <section className="hero" id="flow" aria-label="Message flow funnel">
        <div className="hero-hd">
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <b>Message flow</b>
            <span className="live"><i />Live</span>
            <SampleChip flag={data.sample.flow} />
          </div>
          <div className="seg" role="group" aria-label="View">
            <button type="button" className={mode === "count" ? "on" : ""} onClick={() => setMode("count")}>Count</button>
            <button type="button" className={mode === "rate" ? "on" : ""} onClick={() => setMode("rate")}>Step rate</button>
          </div>
        </div>

        {data.sources.length > 0 && (
          <div className="srcrow">
            <span>Where they come from</span>
            {data.sources.map((s) => (
              <b key={s.label}><i style={{ background: s.color }} />{s.label} {s.pct}%</b>
            ))}
          </div>
        )}

        <div className="hero-bd">
          <ul className="stages">
            {vals.map((v, i) => (
              <li key={NAMES[i]} onMouseEnter={() => hover(i)} onMouseLeave={() => hover(-1)}>
                <i style={{ background: COLORS[i] }} />
                <span>
                  {NAMES[i]}
                  <small>{i ? `${vals[i - 1] ? ((v / vals[i - 1]) * 100).toFixed(1) : "0.0"}% of ${NAMES[i - 1].toLowerCase()}` : "this week"}</small>
                </span>
                <b>{mode === "count" ? inr(Math.round(v * intro)) : i ? `${vals[i - 1] ? ((v / vals[i - 1]) * 100).toFixed(1) : "0.0"}%` : "100%"}</b>
              </li>
            ))}
          </ul>

          <div className="fwrap">
            <canvas ref={cvRef} id="fcv" role="img" aria-label="Animated funnel: each dot is a message moving from sent to won" />
          </div>

          <div className="ringbox">
            <svg ref={ringSvgRef} id="ringsvg" viewBox="0 0 140 140" width="150" height="150" role="img"
              aria-label={goal ? `${goal.label.toLowerCase()} ${Math.round(goal.pct * 100)} percent` : "No goal set"}>
              <circle cx="70" cy="70" r="58" fill="none" stroke="rgba(0,128,105,.14)" strokeWidth="10" />
              <circle cx="70" cy="70" r="58" fill="none" stroke="#008069" strokeWidth="10" strokeLinecap="round"
                transform="rotate(-90 70 70)" strokeDasharray={RING_C} strokeDashoffset={goal ? ringOffset : RING_C} />
              <text x="70" y="58" textAnchor="middle" fontSize="10" fill="#667781" letterSpacing="1.4">{goal ? goal.label : "NO GOAL SET"}</text>
              <text x="70" y="84" textAnchor="middle" fontSize="26" fontWeight="650" fill="#111B21" fontFamily="Sora,system-ui">
                {goal ? `${Math.round(ringShown * 100)}%` : "—"}
              </text>
              <text x="70" y="101" textAnchor="middle" fontSize="10.5" fill="#667781">{goal ? goal.achievedText : "Add one in Customize"}</text>
            </svg>
            {goal ? (
              <div className="chipw">{goalChip(goalMetric, data)}</div>
            ) : (
              <div className="chipw set" role="button" tabIndex={0} onClick={onSetGoal}
                onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onSetGoal(); } }}>
                ＋ Set a goal
              </div>
            )}
          </div>
        </div>

        <div className="hero-ft" aria-live="polite">
          <span className="live"><i />Now</span>
          {tk ? <span><b>{tk.who}</b> {tk.rest}</span> : <span>Activity will show here as it happens.</span>}
        </div>
      </section>

      <section className="nba" aria-label="Next best action">
        <div className="nb-i">↗</div>
        <div className="nb-t">
          <b>{data.nextAction.title}</b> {data.nextAction.detail}
          {data.nextAction.segment > 0 ? (
            <span>
              Follow up the <b>{inr(data.nextAction.segment)} who read twice</b> with a button template: est.{" "}
              <b>+{inr(data.nextAction.estReplies)} replies</b> for ≈ ₹{inr(data.nextAction.estCost)} (₹{data.nextAction.costPerReply} per reply).
            </span>
          ) : null}
        </div>
        <div style={{ display: "flex", gap: 8, flexShrink: 0 }}>
          {data.nextAction.segment > 0 ? <button type="button" className="btn sm">Preview segment</button> : null}
          <Link className="btn primary sm" href={data.nextAction.href}>{data.nextAction.cta}</Link>
        </div>
      </section>
    </>
  );
}
