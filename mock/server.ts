// Local stand-in for the tick endpoint. It answers with messages shaped like the docs' examples
// (see messages.ts) and sends generated sample prices, not market data.
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { WebSocketServer, type WebSocket } from 'ws'
import { TICK_PATH } from '../src/protocol'
import { SAMPLE_PRICES, invalidTopic, keepalivePong, subscribeAck, tickMessage, unsubscribeAck } from './messages'

export type Command = { method: string; id: string; params?: { topic?: string; symbol?: string } }
export type Connection = { socket: WebSocket; commands: Command[]; symbols: Set<string> }
export interface MockServer {
  url: string
  /** Every connection so far, with the commands it sent, in order. */
  connections: Connection[]
  /** Moves a symbol's sample price, sends an update to its subscribers and returns the new price. */
  pushUpdate(symbol: string): number
  /** Cuts every connection without a close handshake, like a network drop. */
  dropAll(): void
  close(): Promise<void>
}

export async function startMockServer({ port = 0, tickEveryMs = 0, idleTimeoutMs = 5 * 60_000 } = {}): Promise<MockServer> {
  const wss = new WebSocketServer({ port, path: TICK_PATH })
  await once(wss, 'listening')
  const connections: Connection[] = []
  const prices = new Map(Object.entries(SAMPLE_PRICES))
  const price = (symbol: string) => prices.get(symbol) ?? 100
  const send = (c: Connection, msg: object) => c.socket.readyState === 1 && c.socket.send(JSON.stringify(msg))

  wss.on('connection', (socket) => {
    const conn: Connection = { socket, commands: [], symbols: new Set() }
    connections.push(conn)
    // The docs close an idle socket after 5 minutes without defining idle. Here: no client message.
    let idle = setTimeout(() => socket.close(1000, 'idle'), idleTimeoutMs)
    socket.on('close', () => clearTimeout(idle))
    socket.on('message', (raw) => {
      clearTimeout(idle)
      idle = setTimeout(() => socket.close(1000, 'idle'), idleTimeoutMs)
      const cmd = JSON.parse(String(raw)) as Command
      conn.commands.push(cmd)
      const { topic, symbol = '' } = cmd.params ?? {}
      if (cmd.method === 'keepalivePing') return send(conn, keepalivePong(cmd.id))
      if (topic !== 'tick') return send(conn, invalidTopic(cmd.id, String(topic)))
      if (cmd.method === 'unsubscribe') {
        conn.symbols.delete(symbol)
        return send(conn, unsubscribeAck(cmd.id))
      }
      conn.symbols.add(symbol)
      send(conn, subscribeAck(cmd.id))
      send(conn, tickMessage('snapshot', symbol, price(symbol)))
    })
  })

  const pushUpdate = (symbol: string) => {
    const next = price(symbol) * (1 + (Math.random() - 0.5) / 500)
    prices.set(symbol, next)
    for (const c of connections) if (c.symbols.has(symbol)) send(c, tickMessage('update', symbol, next))
    return next
  }
  const ticker = tickEveryMs > 0 ? setInterval(() => [...prices.keys()].forEach(pushUpdate), tickEveryMs) : undefined
  const dropAll = () => connections.forEach((c) => c.socket.terminate())

  return {
    url: `ws://localhost:${(wss.address() as AddressInfo).port}${TICK_PATH}`,
    connections,
    pushUpdate,
    dropAll,
    async close() {
      clearInterval(ticker)
      dropAll()
      await new Promise((resolve) => wss.close(resolve))
    },
  }
}
