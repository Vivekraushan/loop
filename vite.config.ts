import { createReadStream, existsSync, statSync } from 'node:fs'
import type { ServerResponse } from 'node:http'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig, type Connect } from 'vite'

const hlsFixtureDirectory = fileURLToPath(new URL('./public/hls-demo/', import.meta.url))

function serveHlsFixture(
  request: Connect.IncomingMessage,
  response: ServerResponse,
  next: Connect.NextFunction,
) {
  const pathname = request.url?.split('?', 1)[0]
  if (!pathname?.startsWith('/hls-demo/')) return next()

  const filename = pathname.slice('/hls-demo/'.length)
  if (!/^(stream\.m3u8|segment-\d{3}\.mp2t)$/.test(filename)) return next()
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.statusCode = 405
    response.setHeader('Allow', 'GET, HEAD')
    response.end()
    return
  }

  const filepath = resolve(hlsFixtureDirectory, filename)
  if (!existsSync(filepath)) {
    response.statusCode = 404
    response.end('Not found')
    return
  }

  response.statusCode = 200
  response.setHeader(
    'Content-Type',
    filename.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : 'video/mp2t',
  )
  response.setHeader('Access-Control-Allow-Origin', '*')
  response.setHeader('Content-Length', statSync(filepath).size)
  if (request.method === 'HEAD') {
    response.end()
    return
  }

  createReadStream(filepath).pipe(response)
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    {
      name: 'loop-hls-fixture-mime',
      configureServer(server) {
        server.middlewares.use(serveHlsFixture)
      },
      configurePreviewServer(server) {
        server.middlewares.use(serveHlsFixture)
      },
    },
  ],
})
