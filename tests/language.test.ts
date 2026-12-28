import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, it } from 'vitest'
import { checkUrl } from '../src/schema.js'

it('asks for no language, so a site that cannot read "*" answers', async () => {
  const seen: (string | undefined)[] = []
  const server = createServer((req, res) => {
    seen.push(req.headers['accept-language'])
    const root = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    const types: Record<string, [string, string]> = {
      '/robots.txt': ['text/plain', `User-agent: *\nDisallow: /x\nSitemap: ${root}/sitemap.xml\n`],
      '/sitemap.xml': ['application/xml', `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${root}/page</loc></url></urlset>`]
    }
    const [type, body] = types[req.url!] ?? ['text/html', `<html><head><link rel="alternate" hreflang="en" href="${root}/page"><link rel="alternate" hreflang="fr" href="${root}/fr"></head><body></body></html>`]
    res.writeHead(200, { 'content-type': type })
    res.end(body)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    await checkUrl(base + '/page')
    expect(seen.length).toBeGreaterThan(0)
    expect([...new Set(seen)]).toEqual([''])
  } finally {
    server.closeAllConnections()
    server.close()
  }
})
