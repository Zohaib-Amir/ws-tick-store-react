// Message shapes follow the Bullish WebSocket docs:
//   ticks:     https://docs.exchange.bullish.com/websocket/public/market-data/ticks
//   keepalive: https://docs.exchange.bullish.com/websocket/protocol/keepalive
//   servers:   https://docs.exchange.bullish.com/websocket/servers/server

export const TICK_PATH = '/trading-api/v1/market-data/tick'
export const SERVERS = { prod: 'wss://api.exchange.bullish.com', simnext: 'wss://api.simnext.bullish-test.com' }

/** A V1TATickerResponse. The docs send every value as a string; only the fields read here are typed. */
export interface Tick {
  symbol: string
  last?: string
  bestBid?: string
  bestAsk?: string
  [field: string]: unknown
}

export type Incoming =
  | { kind: 'tick'; type: 'snapshot' | 'update'; tick: Tick }
  | { kind: 'result'; id: string; code: number; message: string }
  | { kind: 'error'; id: string; code: string; name: string }
  | { kind: 'ignored'; reason: string }

let seq = Date.now()

/** JSON-RPC command. The docs describe id as a unique unsigned long, sent as a string. */
function command(method: string, params: Record<string, string> = {}): string {
  return JSON.stringify({ jsonrpc: '2.0', type: 'command', method, params, id: String(seq++) })
}

export const subscribeTick = (symbol: string) => command('subscribe', { topic: 'tick', symbol })
export const unsubscribeTick = (symbol: string) => command('unsubscribe', { topic: 'tick', symbol })
export const keepalivePing = () => command('keepalivePing')

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const ignored = (reason: string): Incoming => ({ kind: 'ignored', reason })

/** Never throws. Anything it does not recognise comes back as { kind: 'ignored' }. */
export function parseMessage(raw: unknown): Incoming {
  if (typeof raw !== 'string') return ignored('non-text frame')
  let msg: unknown
  try {
    msg = JSON.parse(raw)
  } catch {
    return ignored('invalid JSON')
  }
  if (!isObj(msg)) return ignored('not an object')
  const id = String(msg.id ?? '')
  if (isObj(msg.result)) {
    // Subscribe acks send responseCode "200"; unsubscribe acks and keepalive pongs send 200.
    return { kind: 'result', id, code: Number(msg.result.responseCode), message: String(msg.result.message ?? '') }
  }
  if (isObj(msg.error)) {
    return { kind: 'error', id, code: String(msg.error.errorCode ?? msg.error.code), name: String(msg.error.errorCodeName ?? '') }
  }
  if (msg.dataType !== 'V1TATickerResponse') return ignored(`dataType ${String(msg.dataType)}`)
  if ((msg.type !== 'snapshot' && msg.type !== 'update') || !isObj(msg.data) || typeof msg.data.symbol !== 'string') {
    return ignored('malformed tick')
  }
  return { kind: 'tick', type: msg.type, tick: msg.data as Tick }
}
