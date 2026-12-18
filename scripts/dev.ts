// `npm run dev`: starts the mock tick server and `next dev`.
// With MODE=live the mock is skipped and the page connects to the public production endpoint.
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { startMockServer, type MockServer } from '../mock/server'
import { SERVERS, TICK_PATH } from '../src/protocol'

const live = process.env.MODE === 'live'
const port = 8787
const url = live ? SERVERS.prod + TICK_PATH : `ws://localhost:${port}${TICK_PATH}`

const next = spawn('next dev', {
  shell: true,
  stdio: ['ignore', 'inherit', 'inherit'],
  env: { ...process.env, NEXT_PUBLIC_TICK_URL: url, NEXT_PUBLIC_SYMBOLS: process.env.SYMBOLS ?? '' },
})
next.on('exit', (code) => process.exit(code ?? 0))

if (!live) {
  const start = () => startMockServer({ port, tickEveryMs: 250 })
  let mock: MockServer | null = await start()
  console.log(`mock tick server (sample data) on ${url}`)
  console.log('type s + Enter to stop the mock server, r + Enter to restart it')
  createInterface({ input: process.stdin }).on('line', async (line) => {
    if (line.trim() === 's' && mock) {
      await mock.close()
      mock = null
      console.log('mock server stopped')
    } else if (line.trim() === 'r' && !mock) {
      mock = await start()
      console.log('mock server restarted')
    }
  })
}
