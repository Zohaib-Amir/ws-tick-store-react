'use client'
import { SAMPLE_SYMBOLS } from '../mock/messages'
import { TICK_PATH } from '../src/protocol'
import { TickStore } from '../src/tick-store'
import { TickStoreContext, useFeedStatus, useTick } from '../src/use-tick'

const url = process.env.NEXT_PUBLIC_TICK_URL || `ws://localhost:8787${TICK_PATH}`
const symbols = process.env.NEXT_PUBLIC_SYMBOLS ? process.env.NEXT_PUBLIC_SYMBOLS.split(',') : SAMPLE_SYMBOLS

// One store for the page. It opens the socket on the first useTick subscription, so only in the browser.
const store = new TickStore({ url, staleAfterMs: 5_000 })

function Row({ symbol }: { symbol: string }) {
  const { tick, stale } = useTick(symbol)
  const cells = [symbol, tick?.last, tick?.bestBid, tick?.bestAsk, !tick ? 'waiting' : stale ? 'stale' : 'live']
  return <tr style={{ color: stale ? '#aaa' : undefined }}>{cells.map((text, i) => <td key={i}>{text ?? '-'}</td>)}</tr>
}

function Status() {
  return (
    <p>
      feed: <b>{useFeedStatus()}</b> <code>{url}</code>
    </p>
  )
}

export default function Page() {
  return (
    <TickStoreContext value={store}>
      <h1>ws-tick-store-react</h1>
      <Status />
      <table cellPadding={6}>
        <thead>
          <tr>{['symbol', 'last', 'bid', 'ask', 'state'].map((h) => <th key={h} align="left">{h}</th>)}</tr>
        </thead>
        <tbody>{symbols.map((symbol) => <Row key={symbol} symbol={symbol} />)}</tbody>
      </table>
      {url.startsWith('ws://localhost') && <p>Prices come from the local mock server and are generated sample data.</p>}
    </TickStoreContext>
  )
}
