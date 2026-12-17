import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Proxies served by the agent server (code/agent_server.py). In dev and
// preview mode Vite must forward them, otherwise requests fall back to the
// single page (index.html): the depth image then never loaded.
const AGENT = process.env.CLAWBOT_AGENT ?? 'http://127.0.0.1:8100'

const relay = {
  '/depth-preview': AGENT,
  '/camera': AGENT,
  '/robot-state': AGENT,
  '/run': AGENT,
  '/health': AGENT,
  '/transcribe': AGENT,
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: { proxy: relay },
  preview: { proxy: relay },
})
