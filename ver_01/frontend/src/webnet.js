/* SPIDERWEB freeway: concentric artery rings + radial veins, optionally warped to a country outline.
   Uses the unchanged Gipps / virtual-leader core in sim.js; adds congestion-aware destination routing. */
import { Traffic, P, at } from './sim.js'
import { countryShape } from './geo.js'

const TAU = Math.PI * 2, mod = (a, b) => ((a % b) + b) % b
const cubic = (a, b, c, d, n) => Array.from({ length: n + 1 }, (_, i) => { const t = i / n, u = 1 - t; return [0, 1].map(k => u * u * u * a[k] + 3 * u * u * t * b[k] + 3 * u * t * t * c[k] + t * t * t * d[k]) })

export function buildWeb({ rings = 6, spokes = 16, country = null, R = 1800, rho0 = .16, rho1 = .94, delta = 20, gateRate = .7, pExit = .32 } = {}) {
  const shape = country ? countryShape(country) : { name: 'THE WEB', border: [], cities: [], rho: () => R }
  const rad = Array.from({ length: rings }, (_, i) => rho0 + (rho1 - rho0) * i / (rings - 1))
  const Pt = (ri, th) => { const r = shape.rho(th) * rad[ri]; return [r * Math.cos(th), r * Math.sin(th)] }
  const speed = (ri, th) => { const e = .004, a = Pt(ri, th - e), b = Pt(ri, th + e); return Math.hypot(b[0] - a[0], b[1] - a[1]) / (2 * e) }
  const Tn = (ri, th) => { const e = .004, a = Pt(ri, th - e), b = Pt(ri, th + e), l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l] }
  const lanes = [], add = o => { const L = { vs: [], next: [], preds: [], w: 0, acc: 0, vmax: 50, ...o }; lanes.push(L); return L }
  const N = spokes, slot = k => TAU * k / N

  // 1. events on every ring: slot k has a D (diverge) at phi-d and an M (merge) at phi+d
  const ev = [], segs = []
  for (let ri = 0; ri < rings; ri++) {
    const slotLen = Array.from({ length: 24 }, (_, i) => speed(ri, TAU * i / 24)).reduce((a, b) => a + b) / 24 * TAU / N
    const d = Math.min(delta, slotLen * .22), E = []
    for (let k = 0; k < N; k++) {
      const ph = slot(k), dt = d / speed(ri, ph)
      E.push({ th: mod(ph - dt, TAU), t: 'D', k, ri }, { th: mod(ph + dt, TAU), t: 'M', k, ri })
    }
    E.sort((a, b) => a.th - b.th); ev.push(E)
    segs.push(E.map((e, j) => {
      const nx = E[(j + 1) % E.length], a = e.th, b = nx.th + (j + 1 === E.length ? TAU : 0)
      const n = Math.max(3, Math.ceil(speed(ri, (a + b) / 2) * (b - a) / 10)), pts = []
      for (let s = 0; s <= n; s++) pts.push(Pt(ri, a + (b - a) * s / n))
      return add({ id: `r${ri}.${j}`, kind: 'main', ring: ri, pts })
    }))
  }
  // 2. wire ring segments, veins and gates
  const findM = (ri, k) => ev[ri].findIndex(e => e.t === 'M' && e.k === k)
  let gate = 0
  for (let ri = 0; ri < rings; ri++) ev[ri].forEach((e, j) => {
    const L = segs[ri][j], nx = ev[ri][(j + 1) % ev[ri].length], S = segs[ri][(j + 1) % ev[ri].length]
    L.next.push([S, 1])
    if (nx.t === 'D') {                                   // diverge at the END of L
      const k = nx.k, outSlot = k % 2 === 0, tj = outSlot ? ri + 1 : ri - 1, th = nx.th
      const D = Pt(ri, th), T = Tn(ri, th)
      if (tj >= 0 && tj < rings) {                        // vein to the neighbouring ring
        const mj = findM(tj, k), th2 = ev[tj][mj].th, M = Pt(tj, th2), T2 = Tn(tj, th2), h = Math.hypot(M[0] - D[0], M[1] - D[1]) * .42
        const V = add({ id: `v${ri}>${tj}.${k}`, kind: 'vein', pts: cubic(D, [D[0] + T[0] * h, D[1] + T[1] * h], [M[0] - T2[0] * h, M[1] - T2[1] * h], M, Math.max(4, Math.ceil(h * 2.4 / 10))), next: [[segs[tj][mj], 1]] })
        L.next[0][1] = 1 - pExit; L.next.push([V, pExit])
      } else {                                            // boundary gate: exit stub (outer ring -> outward, inner ring -> inward)
        const sgn = tj >= rings ? 1 : -1, c = Pt(ri, th), l = Math.hypot(c[0], c[1]) || 1, o = [sgn * c[0] / l, sgn * c[1] / l], len = sgn > 0 ? 150 : 90
        const Dn = [D[0] + o[0] * len + T[0] * 50, D[1] + o[1] * len + T[1] * 50]
        const X = add({ id: `x${gate}`, kind: 'exit', gate: k + '/' + ri, pts: cubic(D, [D[0] + T[0] * 60, D[1] + T[1] * 60], [Dn[0] - o[0] * 60, Dn[1] - o[1] * 60], Dn, 12) })
        L.next[0][1] = 1 - pExit; L.next.push([X, pExit]); gate++
      }
    }
    if (e.t === 'M') {                                    // merge at the START of S' (= segs[ri][j]); gate entry when no neighbour feeds it
      const k = e.k, outSlot = k % 2 === 0, fj = outSlot ? ri - 1 : ri + 1
      if (!(fj >= 0 && fj < rings)) {
        const sgn = fj >= rings ? 1 : -1, th = e.th, M = Pt(ri, th), T = Tn(ri, th), l = Math.hypot(M[0], M[1]) || 1, o = [sgn * M[0] / l, sgn * M[1] / l], len = sgn > 0 ? 150 : 90
        const A = [M[0] + o[0] * len - T[0] * 50, M[1] + o[1] * len - T[1] * 50]
        add({ id: `e${gate}`, kind: 'entry', w: gateRate, gate: k + '/' + ri, pts: cubic(A, [A[0] - o[0] * 60, A[1] - o[1] * 60], [M[0] - T[0] * 60, M[1] - T[1] * 60], M, 12), next: [[L, 1]] })
      }
    }
  })
  // 3. geometry bookkeeping (as in buildLayout)
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9
  for (const L of lanes) {
    L.next.forEach(([n]) => n.preds.push(L)); L.cum = [0]
    for (let i = 1; i < L.pts.length; i++) L.cum.push(L.cum[i - 1] + Math.hypot(L.pts[i][0] - L.pts[i - 1][0], L.pts[i][1] - L.pts[i - 1][1]))
    L.len = L.cum[L.cum.length - 1]
    for (const [x, y] of L.pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y) }
  }
  for (const [x, y] of shape.border) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y) }
  return { lanes, bb: [x0, y0, x1, y1], shape, name: shape.name }
}

/* Traffic with destination routing: every vehicle gets an exit gate; at each lane end it takes the next lane on the
   currently cheapest path (travel time x congestion penalty), refreshed every simulated second. */
export class WebTraffic extends Traffic {
  reset() {
    this.exits = this.lanes.filter(L => L.kind === 'exit'); this.lanes.forEach((L, i) => L.i = i)
    this.route(); this.rt = 1; super.reset()
  }
  route() {
    const V = this.lanes.length, cost = new Float64Array(V), nh = this.nh = []
    this.lanes.forEach((L, i) => { const rho = Math.min(1.5, L.vs.length * (P.LEN + P.G0 + .6 * L.vmax) / L.len); cost[i] = L.len / L.vmax * (1 + 4 * rho ** 3) + 1.2 })
    for (const E of this.exits) {
      const dist = new Float64Array(V).fill(Infinity), done = new Uint8Array(V), nxt = new Int32Array(V).fill(-1)
      dist[E.i] = cost[E.i]
      for (let it = 0; it < V; it++) {
        let u = -1, b = Infinity; for (let i = 0; i < V; i++) if (!done[i] && dist[i] < b) { b = dist[i]; u = i }
        if (u < 0) break; done[u] = 1
        for (const p of this.lanes[u].preds) { const nd = cost[p.i] + dist[u]; if (nd < dist[p.i]) { dist[p.i] = nd; nxt[p.i] = u } }
      }
      nh.push(nxt)
    }
  }
  pick(L, v) {
    if (!L.next.length) return null
    if (v && this.nh) {
      if (v.d == null) { let d; do d = (Math.random() * this.exits.length) | 0; while (L.gate && this.exits[d].gate === L.gate); v.d = d }
      const n = this.nh[v.d][L.i]; if (n >= 0) return this.lanes[n]
    }
    return super.pick(L)
  }
  step(dt) { this.rt -= dt; if (this.rt <= 0) { this.route(); this.rt = 1 } super.step(dt) }
  /* worst bumper-to-bumper gap on any lane (must stay > 0) */
  minGap() {
    let m = Infinity
    for (const L of this.lanes) for (let k = 0; k + 1 < L.vs.length; k++) m = Math.min(m, L.vs[k + 1].s - L.vs[k].s - P.LEN)
    return m
  }
  draw(c, W, H) {
    c.globalCompositeOperation = 'source-over'; c.fillStyle = 'rgba(4,5,14,.24)'; c.fillRect(0, 0, W, H)
    const [x0, y0, x1, y1] = this.bb, s = Math.min(W / (x1 - x0 + 260), H / (y1 - y0 + 260)), ox = W / 2 - (x0 + x1) / 2 * s, oy = H / 2 - (y0 + y1) / 2 * s
    c.save(); c.translate(ox, oy); c.scale(s, s); c.globalCompositeOperation = 'lighter'; c.lineJoin = 'round'
    const bd = this.shape?.border || []
    if (bd.length) { c.beginPath(); bd.forEach(([x, y], i) => i ? c.lineTo(x, y) : c.moveTo(x, y)); c.closePath(); c.strokeStyle = 'rgba(80,220,255,.35)'; c.lineWidth = 2 / s; c.stroke() }
    for (const L of this.lanes) { c.beginPath(); L.pts.forEach(([x, y], i) => i ? c.lineTo(x, y) : c.moveTo(x, y)); c.strokeStyle = 'rgba(90,110,255,.10)'; c.lineWidth = 11; c.stroke(); c.strokeStyle = L.kind === 'vein' ? 'rgba(190,140,255,.30)' : 'rgba(140,160,255,.22)'; c.lineWidth = .8; c.stroke() }
    for (const L of this.lanes) for (const v of L.vs) {
      const [x, y, a] = at(L, v.s), g = Math.max(L.kind === 'entry' || L.kind === 'vein' ? 1 : 0, v.g / 4), col = `rgb(${255 - 210 * g | 0},${45 + 210 * g | 0},${85 + 53 * g | 0})`
      c.save(); c.translate(x, y); c.rotate(a); c.globalAlpha = .16; c.fillStyle = col; c.fillRect(-10, -4, 20, 8); c.globalAlpha = 1; c.fillRect(-4.5, -1.7, 9, 3.4); c.restore()
    }
    c.restore()
  }
}
