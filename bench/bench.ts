// `npm run bench`: replays 1,000 sample tick messages over 2 s of simulated time into a small React
// tree and counts commits for (a) setState on every message and (b) TickStore + useTick.
// Each message is delivered in its own act(), like socket messages arriving in separate tasks.
// Runs in jsdom: the counts show relative render work, not browser frame times.
import { JSDOM } from 'jsdom'
import type { ReactElement } from 'react'
import { SAMPLE_PRICES, SAMPLE_SYMBOLS, tickMessage } from '../mock/messages'
import { parseMessage, type Tick } from '../src/protocol'
import { TickStore, type SocketLike } from '../src/tick-store'

const MESSAGES = 1000
const DURATION_MS = 2000
const FRAME_MS = 1000 / 60

const dom = new JSDOM('<!doctype html><body></body>')
Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })
const { act, createElement: h, Profiler, useEffect, useState, version } = await import('react')
const { createRoot } = await import('react-dom/client')
const { TickStoreContext, useTick } = await import('../src/use-tick')

// Sample feed: a snapshot per symbol, then updates round-robin on a deterministic walk.
const prices = { ...SAMPLE_PRICES }
const feed = Array.from({ length: MESSAGES }, (_, i) => {
  const symbol = SAMPLE_SYMBOLS[i % SAMPLE_SYMBOLS.length]
  prices[symbol] *= 1 + Math.sin(i) / 1000
  const type = i < SAMPLE_SYMBOLS.length ? 'snapshot' : 'update'
  return JSON.stringify(tickMessage(type, symbol, prices[symbol], (i * DURATION_MS) / MESSAGES))
})

let [commits, rowRenders, clock] = [0, 0, 0]
const tree = (Row: (props: { symbol: string }) => ReactElement) =>
  h(Profiler, { id: 'root', onRender: () => commits++ },
    SAMPLE_SYMBOLS.map((symbol) => h(Profiler, { key: symbol, id: symbol, onRender: () => rowRenders++ }, h(Row, { symbol }))))

async function run(name: string, element: ReactElement, deliver: (raw: string) => void, frame?: () => void) {
  const container = document.createElement('div')
  const root = createRoot(container)
  await act(async () => root.render(element))
  commits = rowRenders = 0
  let nextFrame = FRAME_MS
  for (let i = 0; i < MESSAGES; i++) {
    clock = (i * DURATION_MS) / MESSAGES
    for (; frame && nextFrame <= clock; nextFrame += FRAME_MS) await act(frame)
    await act(() => deliver(feed[i]))
  }
  if (frame) await act(frame)
  const result = { name, commits, rowRenders, text: container.textContent }
  await act(() => root.unmount())
  return result
}

// (a) Plain setState: every row listens to every message.
const plainListeners = new Set<(tick: Tick) => void>()
function PlainRow({ symbol }: { symbol: string }) {
  const [tick, setTick] = useState<Tick | null>(null)
  useEffect(() => {
    const listener = (t: Tick) => t.symbol === symbol && setTick(t)
    plainListeners.add(listener)
    return () => void plainListeners.delete(listener)
  }, [symbol])
  return h('span', null, tick?.last ?? '-')
}
const plain = await run('setState per message', tree(PlainRow), (raw) => {
  const msg = parseMessage(raw)
  if (msg.kind === 'tick') plainListeners.forEach((listener) => listener(msg.tick))
})

// (b) TickStore fed through a stand-in socket, with frames driven by the simulated clock.
let socket: SocketLike | null = null
class BenchSocket implements SocketLike {
  readyState = 0
  onopen: SocketLike['onopen'] = null
  onmessage: SocketLike['onmessage'] = null
  onclose: SocketLike['onclose'] = null
  onerror: SocketLike['onerror'] = null
  constructor() {
    socket = this
    queueMicrotask(() => ((this.readyState = 1), this.onopen?.({})))
  }
  send() {}
  close() {}
}
const frames: Array<() => void> = []
const store = new TickStore({ url: 'bench://', WebSocket: BenchSocket, scheduleFrame: (f) => frames.push(f), now: () => clock, pingIntervalMs: 0 })
function StoreRow({ symbol }: { symbol: string }) {
  return h('span', null, useTick(symbol).tick?.last ?? '-')
}
const batched = await run('TickStore, one notify per frame', h(TickStoreContext, { value: store }, tree(StoreRow)),
  (raw) => socket?.onmessage?.({ data: raw }), () => frames.splice(0).forEach((flush) => flush()))
store.close()

console.log(`${MESSAGES} sample messages, ${SAMPLE_SYMBOLS.length} symbols, ${DURATION_MS} ms simulated, ` +
  `frames every ${FRAME_MS.toFixed(1)} ms, React ${version} in jsdom\n`)
console.log('approach'.padEnd(32) + 'messages'.padStart(10) + 'commits'.padStart(10) + 'row renders'.padStart(13))
for (const r of [plain, batched]) {
  console.log(r.name.padEnd(32) + String(MESSAGES).padStart(10) + String(r.commits).padStart(10) + String(r.rowRenders).padStart(13))
}
console.log(`\nfinal prices identical in both trees: ${plain.text === batched.text ? 'yes' : 'NO'}`)
