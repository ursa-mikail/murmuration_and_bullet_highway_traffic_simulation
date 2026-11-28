// Headless run of the real engine -> JSON frames for render.py
//   node dump.mjs <web|us|cn|ru> <out.json> [demand=.6] [warm=90] [frames=150] [simSecPerFrame=.2] [seed=7]
const [, , key = 'web', out = `${key}.json`, demand = '.6', warm = '90', frames = '150', spf = '.2', seed = '7'] = process.argv
let a = +seed; Math.random = () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 }
const { buildWeb, WebTraffic } = await import('../frontend/src/webnet.js')
const { at } = await import('../frontend/src/sim.js')
import fs from 'fs'
const lay = buildWeb(key === 'web' ? { rings: 6, spokes: 16 } : { country: key, rings: 6, spokes: 16 })
const T = new WebTraffic(lay, +demand), DT = 1 / 30
const step = (sec) => { for (let i = 0, n = Math.round(sec / DT); i < n; i++) T.step(DT) }
let worst = Infinity
const log = []
for (let t = 0; t < +warm; t += 5) { step(5); worst = Math.min(worst, T.minGap()); const s = T.stats(); log.push(`t=${(t + 5)} veh=${s.veh} kmh=${s.kmh.toFixed(0)} flow/min=${s.rate.toFixed(0)} cleared=${s.cleared} hard=${s.hard}`) }
console.error(log.join('\n'))
const F = []
for (let f = 0; f < +frames; f++) {
  step(+spf); worst = Math.min(worst, T.minGap())
  const v = []; for (const L of T.lanes) for (const c of L.vs) { const [x, y, an] = at(L, c.s), g = Math.max(L.kind === 'entry' || L.kind === 'vein' ? 1 : 0, c.g / 4); v.push([+x.toFixed(1), +y.toFixed(1), +an.toFixed(2), +g.toFixed(2), +c.v.toFixed(1)]) }
  const s = T.stats(); F.push({ v, st: { veh: s.veh, kmh: +s.kmh.toFixed(1), rate: +s.rate.toFixed(1), cleared: s.cleared, hard: s.hard } })
}
const meta = { name: lay.name, bb: lay.bb, border: lay.shape.border, cities: lay.shape.cities, lanes: lay.lanes.map(L => ({ k: L.kind, p: L.pts.map(([x, y]) => [+x.toFixed(1), +y.toFixed(1)]) })), minGap: worst, lanesN: lay.lanes.length, hardEnd: T.hard }
fs.writeFileSync(out, JSON.stringify({ meta, frames: F }))
console.error(`${lay.name}: lanes=${lay.lanes.length} worst bumper gap over whole run = ${worst.toFixed(2)} m (>0 => no overlap), hard brakes=${T.hard}`)
