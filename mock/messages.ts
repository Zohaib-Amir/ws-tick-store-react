// SAMPLE DATA, not market data. Message shapes are copied from the examples on
//   https://docs.exchange.bullish.com/websocket/public/market-data/ticks
//   https://docs.exchange.bullish.com/websocket/protocol/keepalive
// Prices are generated. Only field names and value formats come from the docs.

const ok = (id: string, responseCode: string | number, message: string) =>
  ({ id, jsonrpc: '2.0', result: { responseCodeName: 'OK', responseCode, message } })

// The docs' examples mix types: subscribe acks carry "200", unsubscribe acks and pongs carry 200.
export const subscribeAck = (id: string) => ok(id, '200', 'Successfully subscribed')
export const unsubscribeAck = (id: string) => ok(id, 200, 'Successfully unsubscribed')
export const keepalivePong = (id: string) => ok(id, 200, 'Keep alive pong')
export const invalidTopic = (id: string, topic: string) =>
  ({ id, jsonrpc: '2.0', error: { code: '-32602', errorCode: '29013', errorCodeName: `'${topic}' is not a valid topic` } })

/** The data object of the docs' snapshot example. */
const DOC_TICK = {
  askVolume: '3.56000000', average: '5200.0400', baseVolume: '1.00000000', bestAsk: '6543.0000',
  bestBid: '2345.0000', bidVolume: '2.00000000', change: '0.0000', close: '5200.0400',
  createdAtTimestamp: '1591058897000', publishedAtTimestamp: '1591058898000', high: '5200.0400',
  last: '5200.0400', lastTradeDatetime: '2020-06-02T00:40:39.500Z', lastTradeSize: '1.00000000',
  low: '5200.0400', open: '5200.0400', percentage: '0.00', quoteVolume: '5200.0400', symbol: 'BTC-USDC-PERP',
  vwap: '5200.0400', currentPrice: '0.0007',
  ammData: [
    { feeTierId: '1', currentPrice: '0.0007', bidSpreadFee: '0.00000005', askSpreadFee: '0.00000006' },
    { feeTierId: '2', currentPrice: '0.0017', bidSpreadFee: '0.00000015', askSpreadFee: '0.00000016' },
  ],
  createdAtDatetime: '2020-06-02T00:48:17.000Z', markPrice: '26000.0000', fundingRate: '0.114100',
  openInterest: '9.00000000',
}

/** Sample symbols and made-up starting prices (BTC uses the docs example's 5200.04). */
export const SAMPLE_PRICES: Record<string, number> = { 'BTC-USDC-PERP': 5200.04, 'ETH-USDC-PERP': 310.25, 'SOL-USDC-PERP': 22.1 }
export const SAMPLE_SYMBOLS = Object.keys(SAMPLE_PRICES)

export function tickMessage(type: 'snapshot' | 'update', symbol: string, price: number, at = Date.now()) {
  const fmt = (n: number) => n.toFixed(4)
  const [last, bestBid, bestAsk] = [fmt(price), fmt(price * 0.9999), fmt(price * 1.0001)]
  return {
    type,
    dataType: 'V1TATickerResponse',
    data: { ...DOC_TICK, symbol, last, close: last, bestBid, bestAsk, createdAtTimestamp: String(at), publishedAtTimestamp: String(at) },
  }
}
