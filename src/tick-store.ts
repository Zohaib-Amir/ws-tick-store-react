import { keepalivePing, parseMessage, subscribeTick, unsubscribeTick, type Tick } from './protocol'

/** The part of the browser WebSocket API the store uses. The `ws` package fits it too. */
export interface SocketLike {
  readonly readyState: number
  send(data: string): void
  close(): void
  onopen: ((ev: any) => void) | null
  onmessage: ((ev: any) => void) | null
  onclose: ((ev: any) => void) | null
  onerror: ((ev: any) => void) | null
}
export type WebSocketCtor = new (url: string) => SocketLike
export type FeedStatus = 'idle' | 'connecting' | 'open' | 'reconnecting'

export interface TickEntry {
  readonly tick: Tick | null
  /** True once no tick has arrived for `staleAfterMs`. */
  readonly stale: boolean
}

export interface TickStoreOptions {
  url: string
  WebSocket?: WebSocketCtor
  /** keepalivePing period, 0 for none. The docs close an idle socket after 5 minutes. */
  pingIntervalMs?: number
  staleAfterMs?: number
  backoffBaseMs?: number
  backoffMaxMs?: number
  /** Runs `flush` once per burst of messages. Defaults to requestAnimationFrame. */
  scheduleFrame?: (flush: () => void) => void
  now?: () => number
  random?: () => number
}

const OPEN = 1
const EMPTY: TickEntry = Object.freeze({ tick: null, stale: false })

export class TickStore {
  private readonly opts: Required<TickStoreOptions>
  private ws: SocketLike | null = null
  private status: FeedStatus = 'idle'
  private attempt = 0
  private lastMessageAt = 0
  private timers: { ping?: ReturnType<typeof setInterval>; stale?: ReturnType<typeof setInterval>; retry?: ReturnType<typeof setTimeout> } = {}
  private frameQueued = false
  private readonly entries = new Map<string, TickEntry & { at: number }>()
  private readonly pending = new Map<string, Tick>()
  private readonly listeners = new Map<string, Set<() => void>>()
  private readonly statusListeners = new Set<() => void>()

  constructor(options: TickStoreOptions) {
    this.opts = {
      WebSocket: globalThis.WebSocket as unknown as WebSocketCtor,
      pingIntervalMs: 30_000,
      staleAfterMs: 10_000,
      backoffBaseMs: 500,
      backoffMaxMs: 30_000,
      scheduleFrame: (flush) =>
        typeof requestAnimationFrame === 'function' ? requestAnimationFrame(() => flush()) : setTimeout(flush, 16),
      now: () => Date.now(),
      random: Math.random,
      ...options,
    }
  }

  /** Same object until the symbol changes, as useSyncExternalStore requires. */
  get = (symbol: string): TickEntry => this.entries.get(symbol) ?? EMPTY
  getStatus = (): FeedStatus => this.status

  /** The first listener for a symbol subscribes on the socket; the last one to leave unsubscribes. */
  subscribe(symbol: string, listener: () => void): () => void {
    let set = this.listeners.get(symbol)
    if (!set) {
      this.listeners.set(symbol, (set = new Set()))
      if (this.ws?.readyState === OPEN) this.ws.send(subscribeTick(symbol))
      else if (!this.ws && !this.timers.retry) this.connect()
    }
    set.add(listener)
    return () => {
      set.delete(listener)
      // Deferred so a StrictMode unmount/remount does not unsubscribe and resubscribe.
      queueMicrotask(() => {
        if (set.size === 0 && this.listeners.get(symbol) === set) this.release(symbol)
      })
    }
  }

  subscribeStatus = (listener: () => void): (() => void) => {
    this.statusListeners.add(listener)
    return () => this.statusListeners.delete(listener)
  }

  listenerCount(): number {
    let n = this.statusListeners.size
    for (const set of this.listeners.values()) n += set.size
    return n
  }

  /** Disconnects and stops every timer. */
  close(): void {
    clearTimeout(this.timers.retry)
    clearInterval(this.timers.stale)
    this.detach()
    this.timers = {}
    this.attempt = 0
    this.setStatus('idle')
  }

  private connect(): void {
    this.timers.retry = undefined
    const ws = new this.opts.WebSocket(this.opts.url)
    this.ws = ws
    if (this.status === 'idle') this.setStatus('connecting')
    ws.onopen = () => {
      this.attempt = 0
      this.lastMessageAt = this.opts.now()
      this.setStatus('open')
      for (const symbol of this.listeners.keys()) ws.send(subscribeTick(symbol))
      if (this.opts.pingIntervalMs > 0) this.timers.ping = setInterval(() => this.ping(ws), this.opts.pingIntervalMs)
      this.timers.stale ??= setInterval(() => this.checkStale(), Math.min(1000, this.opts.staleAfterMs))
    }
    ws.onmessage = (ev) => this.receive(ev.data)
    ws.onclose = () => this.drop(ws)
    ws.onerror = () => this.drop(ws)
  }

  private ping(ws: SocketLike): void {
    // Nothing received, not even a pong, for two ping periods: treat the socket as dead.
    if (this.opts.now() - this.lastMessageAt > 2 * this.opts.pingIntervalMs) return this.drop(ws)
    ws.send(keepalivePing())
  }

  private drop(ws: SocketLike): void {
    if (ws !== this.ws) return
    this.detach()
    if (this.listeners.size === 0) return this.setStatus('idle')
    // Exponential backoff with full jitter, so many clients do not reconnect in lockstep.
    const ceiling = Math.min(this.opts.backoffMaxMs, this.opts.backoffBaseMs * 2 ** this.attempt++)
    this.timers.retry = setTimeout(() => this.connect(), this.opts.random() * ceiling)
    this.setStatus('reconnecting')
  }

  private detach(): void {
    const ws = this.ws
    if (!ws) return
    this.ws = null
    clearInterval(this.timers.ping)
    ws.onopen = ws.onmessage = ws.onclose = null
    ws.onerror = () => {} // `ws` throws if an error is emitted with no listener, e.g. close() while connecting
    ws.close()
  }

  private release(symbol: string): void {
    this.listeners.delete(symbol)
    this.entries.delete(symbol)
    this.pending.delete(symbol)
    if (this.ws?.readyState === OPEN) this.ws.send(unsubscribeTick(symbol))
    if (this.listeners.size === 0) this.close()
  }

  private receive(data: unknown): void {
    this.lastMessageAt = this.opts.now()
    const msg = parseMessage(data)
    if (msg.kind === 'error') console.warn('tick feed error', msg)
    if (msg.kind !== 'tick' || !this.listeners.has(msg.tick.symbol)) return
    const { symbol } = msg.tick
    const prev = this.pending.get(symbol) ?? this.entries.get(symbol)?.tick
    // Updates are merged onto the last tick in case a feed sends partial updates.
    this.pending.set(symbol, msg.type === 'update' && prev ? { ...prev, ...msg.tick } : msg.tick)
    if (!this.frameQueued) {
      this.frameQueued = true
      this.opts.scheduleFrame(() => this.flush())
    }
  }

  private flush(): void {
    this.frameQueued = false
    const at = this.opts.now()
    const changed = [...this.pending.keys()]
    for (const [symbol, tick] of this.pending) this.entries.set(symbol, { tick, stale: false, at })
    this.pending.clear()
    for (const symbol of changed) this.emit(symbol)
  }

  private checkStale(): void {
    const cutoff = this.opts.now() - this.opts.staleAfterMs
    for (const [symbol, entry] of this.entries) {
      if (entry.stale || entry.at > cutoff) continue
      this.entries.set(symbol, { ...entry, stale: true })
      this.emit(symbol)
    }
  }

  private emit(symbol: string): void {
    this.listeners.get(symbol)?.forEach((listener) => listener())
  }

  private setStatus(status: FeedStatus): void {
    if (status === this.status) return
    this.status = status
    this.statusListeners.forEach((listener) => listener())
  }
}
