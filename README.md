# ws-tick-store-react

A live-price store for the Bullish public tick WebSocket ([ticks](https://docs.exchange.bullish.com/websocket/public/market-data/ticks), [keepalive](https://docs.exchange.bullish.com/websocket/protocol/keepalive), [servers](https://docs.exchange.bullish.com/websocket/servers/server)), with a React 19 `useTick(symbol)` hook on `useSyncExternalStore`.

The feed closes sockets idle for 5 minutes, sends a snapshot then updates, and returns `responseCode` as `"200"` in subscribe acks but `200` in pongs. `src/tick-store.ts` (no React) sends `keepalivePing` every 30 s, reconnects with jittered backoff and resubscribes, flags quiet symbols stale, and batches bursts into one notify per frame.

## Run (Node 22.12+)

```sh
npm i && npm test       # tests against a local mock WebSocket server, fake timers
npm run bench           # render commits: setState per message vs the store
npm run dev             # Next.js page on :3000 fed by the mock; s or r + Enter stops or restarts it
MODE=live npm run dev   # against wss://api.exchange.bullish.com
```

Docker: `docker compose run --rm app sh -c "npm i && npm test"`, same for `npm run bench`; dev needs `--service-ports` (`WEB_PORT` remaps 3000). Clean up: `docker compose down -v --remove-orphans`.

## Bench output

```
approach                          messages   commits  row renders
setState per message                  1000      1000         1000
TickStore, one notify per frame       1000       120          360
```

1,000 sample messages, 3 symbols, 2 simulated seconds; each message in its own `act()`, frames every 16.7 ms. jsdom counts show relative render work, not browser frame times.

## Rough edges

- Mock messages copy the docs' example shapes; prices are generated. The mock treats "idle" (undefined in the docs) as no client messages.
- Live mode is untested: production and simnext both returned HTTP 403 here, and symbol names are unchecked (override with `SYMBOLS=A,B`). Next step: check on simnext which markets the stream covers.
- The stale flag can't tell a quiet market from a dead feed; the status line can.
