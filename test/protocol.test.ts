import { describe, expect, it } from 'vitest'
import { keepalivePing, parseMessage, subscribeTick } from '../src/protocol'

// Copied from the examples on https://docs.exchange.bullish.com/websocket/public/market-data/ticks
const SUBSCRIBE_ACK = '{"id":"1611082473000","jsonrpc":"2.0","result":{"responseCodeName":"OK","responseCode":"200","message":"Successfully subscribed"}}'
const PONG = '{"id":"1611082473000","jsonrpc":"2.0","result":{"responseCodeName":"OK","responseCode":200,"message":"Keep alive pong"}}'
const REJECT = '{"id":"1611082473000","jsonrpc":"2.0","error":{"code":"-32602","errorCode":"29013","errorCodeName":"\'abcde\' is not a valid topic"}}'
const UPDATE = '{"type":"update","dataType":"V1TATickerResponse","data":{"symbol":"BTC-USDC-PERP","last":"5200.0400","bestBid":"2345.0000","bestAsk":"6543.0000"}}'

describe('parseMessage', () => {
  it('reads responseCode as a string (subscribe ack) and as a number (pong)', () => {
    expect(parseMessage(SUBSCRIBE_ACK)).toEqual({ kind: 'result', id: '1611082473000', code: 200, message: 'Successfully subscribed' })
    expect(parseMessage(PONG)).toEqual({ kind: 'result', id: '1611082473000', code: 200, message: 'Keep alive pong' })
  })

  it('returns snapshots and updates as ticks', () => {
    expect(parseMessage(UPDATE)).toMatchObject({ kind: 'tick', type: 'update', tick: { symbol: 'BTC-USDC-PERP', last: '5200.0400' } })
    expect(parseMessage(UPDATE.replace('"update"', '"snapshot"'))).toMatchObject({ kind: 'tick', type: 'snapshot' })
  })

  it('reports subscription rejections', () => {
    expect(parseMessage(REJECT)).toEqual({ kind: 'error', id: '1611082473000', code: '29013', name: "'abcde' is not a valid topic" })
  })

  it('ignores unknown dataType values and junk without throwing', () => {
    // Made up: a dataType this client has never seen.
    expect(parseMessage(UPDATE.replace('V1TATickerResponse', 'V2SomethingNew'))).toEqual({ kind: 'ignored', reason: 'dataType V2SomethingNew' })
    for (const junk of ['', 'not json', 'null', '[]', '42', '{"type":"update","dataType":"V1TATickerResponse"}']) {
      expect(parseMessage(junk).kind).toBe('ignored')
    }
    expect(parseMessage(new ArrayBuffer(4)).kind).toBe('ignored')
  })
})

describe('commands', () => {
  it('match the documented subscribe and keepalivePing shapes', () => {
    const id = expect.stringMatching(/^\d+$/)
    expect(JSON.parse(subscribeTick('BTCUSD'))).toEqual({ jsonrpc: '2.0', type: 'command', method: 'subscribe', params: { topic: 'tick', symbol: 'BTCUSD' }, id })
    expect(JSON.parse(keepalivePing())).toEqual({ jsonrpc: '2.0', type: 'command', method: 'keepalivePing', params: {}, id })
    expect(JSON.parse(keepalivePing()).id).not.toBe(JSON.parse(keepalivePing()).id)
  })
})
