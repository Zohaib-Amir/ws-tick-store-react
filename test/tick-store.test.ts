import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import WebSocket from 'ws'
import { startMockServer, type MockServer } from '../mock/server'
import { TickStore, type TickStoreOptions, type WebSocketCtor } from '../src/tick-store'

const BTC = 'BTC-USDC-PERP'
const ETH = 'ETH-USDC-PERP'
const MINUTE = 60_000

// Records every client socket so tests can check that old ones were detached.
const sockets: TrackedSocket[] = []
class TrackedSocket extends WebSocket {
  received = 0
  constructor(url: string) {
    super(url)
    sockets.push(this)
    this.on('message', () => this.received++)
  }
}

let server: MockServer
let store: TickStore
const makeStore = (opts: Partial<TickStoreOptions> = {}) =>
  (store = new TickStore({ url: server.url, WebSocket: TrackedSocket as unknown as WebSocketCtor, ...opts }))
const subscribed = (i: number) =>
  server.connections[i].commands.filter((c) => c.method === 'subscribe').map((c) => c.params?.symbol).sort()

// Timers are fake; socket I/O is real. Let a few event-loop turns pass so I/O can land.
const ioTurns = async (n = 10) => {
  for (let i = 0; i < n; i++) await new Promise((resolve) => setImmediate(resolve))
}
async function advance(ms: number, step = 1000) {
  for (let t = 0; t < ms; t += step) {
    await vi.advanceTimersByTimeAsync(step)
    await ioTurns()
  }
}
async function until(cond: () => boolean, maxMs = 60_000) {
  for (let t = 0; t <= maxMs; t += 100) {
    await ioTurns()
    if (cond()) return
    await vi.advanceTimersByTimeAsync(100)
  }
  throw new Error(`condition not met within ${maxMs} ms of fake time`)
}

describe('TickStore against the mock server', { timeout: 30_000 }, () => {
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
    sockets.length = 0
    server = await startMockServer()
  })
  afterEach(async () => {
    store.close()
    await server.close()
    vi.useRealTimers()
  })

  it('keeps one socket open through 6 idle minutes because keepalivePing goes out', async () => {
    makeStore()
    store.subscribe(BTC, () => {})
    await until(() => store.get(BTC).tick !== null)
    await advance(6 * MINUTE)
    expect(server.connections).toHaveLength(1)
    expect(sockets[0].readyState).toBe(WebSocket.OPEN)
    const pings = server.connections[0].commands.filter((c) => c.method === 'keepalivePing')
    expect(pings.length).toBeGreaterThanOrEqual(11)
  })

  it('control: with pings off, the mock closes the idle socket at 5 minutes', async () => {
    makeStore({ pingIntervalMs: 0 })
    store.subscribe(BTC, () => {})
    await until(() => store.get(BTC).tick !== null)
    await advance(5 * MINUTE - 2000)
    expect(sockets[0].readyState).toBe(WebSocket.OPEN)
    await advance(3000)
    expect(sockets[0].readyState).toBe(WebSocket.CLOSED)
  })

  it('reconnects and resubscribes every symbol after a server-side drop', async () => {
    makeStore()
    store.subscribe(BTC, () => {})
    store.subscribe(ETH, () => {})
    await until(() => store.get(BTC).tick !== null && store.get(ETH).tick !== null)
    server.dropAll()
    await until(() => store.getStatus() === 'reconnecting')
    await until(() => store.getStatus() === 'open' && server.connections[1]?.symbols.size === 2)
    expect(subscribed(1)).toEqual([BTC, ETH])
    const price = server.pushUpdate(BTC)
    await until(() => store.get(BTC).tick?.last === price.toFixed(4))
  })

  it('keeps retrying while the server is down and recovers when it is back', async () => {
    makeStore({ staleAfterMs: 5_000 })
    store.subscribe(BTC, () => {})
    await until(() => store.get(BTC).tick !== null)
    const port = new URL(server.url).port
    await server.close()
    await advance(20_000)
    expect(store.getStatus()).toBe('reconnecting')
    expect(store.get(BTC).stale).toBe(true)
    expect(sockets.length).toBeGreaterThan(3) // several refused attempts, spaced by backoff
    server = await startMockServer({ port: Number(port) })
    await until(() => store.getStatus() === 'open' && !store.get(BTC).stale)
    expect(subscribed(0)).toEqual([BTC])
  })

  it('marks a symbol stale after the quiet period and clears it on the next tick', async () => {
    makeStore({ staleAfterMs: 5_000 })
    store.subscribe(BTC, () => {})
    await until(() => store.get(BTC).tick !== null)
    await advance(4_000)
    expect(store.get(BTC).stale).toBe(false)
    await advance(2_000)
    expect(store.get(BTC).stale).toBe(true)
    server.pushUpdate(BTC)
    await until(() => !store.get(BTC).stale)
  })

  it('has no duplicate subscriptions or leaked listeners after three reconnects', async () => {
    makeStore()
    const calls = { a: 0, b: 0 }
    const unsubscribe = [
      store.subscribe(BTC, () => calls.a++),
      store.subscribe(BTC, () => calls.b++),
      store.subscribe(ETH, () => {}),
      store.subscribe(ETH, () => {}),
    ]
    await until(() => server.connections[0]?.symbols.size === 2)
    for (let i = 1; i <= 3; i++) {
      server.dropAll()
      await until(() => store.getStatus() === 'open' && server.connections[i]?.symbols.size === 2)
    }
    expect(server.connections).toHaveLength(4)
    for (let i = 0; i < 4; i++) expect(subscribed(i)).toEqual([BTC, ETH])
    expect(sockets).toHaveLength(4)
    for (const old of sockets.slice(0, 3)) {
      expect(old.readyState).toBe(WebSocket.CLOSED)
      expect([old.onopen, old.onmessage, old.onclose]).toEqual([null, null, null])
    }
    expect(store.listenerCount()).toBe(4)

    calls.a = calls.b = 0
    server.pushUpdate(BTC)
    await until(() => calls.a > 0)
    await advance(1000)
    expect(calls).toEqual({ a: 1, b: 1 })

    unsubscribe.forEach((fn) => fn())
    await until(() => store.getStatus() === 'idle')
    expect(store.listenerCount()).toBe(0)
    expect(sockets[3].readyState).not.toBe(WebSocket.OPEN)
  })

  it('turns a burst of messages into one notification per frame', async () => {
    const frames: Array<() => void> = []
    makeStore({ scheduleFrame: (flush) => frames.push(flush) })
    let notified = 0
    store.subscribe(BTC, () => notified++)
    await until(() => frames.length === 1)
    frames.shift()!() // the snapshot
    notified = 0
    let last = 0
    for (let i = 0; i < 50; i++) last = server.pushUpdate(BTC)
    await until(() => sockets[0].received >= 52) // ack + snapshot + 50 updates
    expect(frames).toHaveLength(1)
    expect(notified).toBe(0)
    frames.shift()!()
    expect(notified).toBe(1)
    expect(store.get(BTC).tick?.last).toBe(last.toFixed(4))
  })
})
