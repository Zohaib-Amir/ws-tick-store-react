import type { NextConfig } from 'next'

// Keep `next dev` from writing AGENTS.md into the project.
const config: NextConfig = { agentRules: false, experimental: { agentUpgrade: false } }

export default config
