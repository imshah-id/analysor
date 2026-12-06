import { describe, expect, it } from 'vitest'
import { makeEntry } from './helpers'
import { analyzeHarPerformance } from '../../src/features/summary/lib/insights'
import { parseHar } from '../../src/features/ingest/lib/har'
import { computeRoi } from '../../src/features/summary/lib/roi'

function parsedTextEntry(responseHeaders: { name: string; value: string }[]) {
  const har = parseHar(
    JSON.stringify({
      log: {
        version: '1.2',
        creator: { name: 'c', version: '1' },
        entries: [
          {
            startedDateTime: '2024-01-01T00:00:00.000Z',
            time: 300,
            request: { method: 'GET', url: 'https://cdn.example.com/app.js', httpVersion: 'HTTP/2', headers: [], queryString: [], cookies: [], headersSize: 0, bodySize: 0 },
            response: {
              status: 200,
              statusText: 'OK',
              httpVersion: 'HTTP/2',
              headers: responseHeaders,
              cookies: [],
              content: { size: 150_000, mimeType: 'application/javascript' },
              headersSize: 200,
              bodySize: 150_000,
              _transferSize: 150_000,
            },
            cache: {},
            timings: { blocked: 0, dns: 0, ssl: 0, connect: 0, send: 5, wait: 100, receive: 195 },
          },
        ],
      },
    }),
    'a.har',
    100,
  )
  return har
}

describe('compression detection on parsed archives', () => {
  it('does not flag a gzip-encoded response parsed from a real HAR as uncompressed', () => {
    const har = parsedTextEntry([
      { name: 'Content-Type', value: 'application/javascript' },
      { name: 'Content-Encoding', value: 'gzip' },
    ])
    const insights = analyzeHarPerformance(har.entries)
    expect(insights.uncompressedCount).toBe(0)
    expect(insights.pillars.transferEfficiency.score).toBe(100)

    const roi = computeRoi(har)
    expect(roi.topRoiTargets.some((t) => t.category === 'Uncompressed Asset')).toBe(false)
  })

  it('still flags a parsed response that has no content-encoding', () => {
    const har = parsedTextEntry([{ name: 'Content-Type', value: 'application/javascript' }])
    expect(analyzeHarPerformance(har.entries).uncompressedCount).toBe(1)
  })
})

describe('performance bottleneck analyzer', () => {
  it('detects high TTFB and uncompressed large text responses', () => {
    const slowEntry = makeEntry({
      index: 0,
      status: 200,
      mimeType: 'application/json',
      transferSize: 50_000,
      timings: { wait: 1200, dns: 60, ssl: 120, connect: 10, send: 5, receive: 20, blocked: 0 },
      responseHeaders: [{ name: 'content-type', value: 'application/json' }], // missing content-encoding
    })

    const result = analyzeHarPerformance([slowEntry])

    expect(result.totalIssues).toBe(4)
    expect(result.scoreImpactingIssues).toBe(2)
    expect(result.ttfbIssuesCount).toBe(1)
    expect(result.uncompressedCount).toBe(1)
    expect(result.highSeverityCount).toBeGreaterThan(0)
    expect(result.score).toBeLessThan(100)
  })

  it('counts a local TTFB finding below the scoring threshold as a suggestion', () => {
    const entry = makeEntry({
      time: 100,
      url: { protocol: 'http', host: 'localhost', port: '3000', pathname: '/', search: '', full: 'http://localhost:3000/' },
      timings: { wait: 350, dns: 0, ssl: 0, connect: 0, send: 0, receive: 0, blocked: 0 },
    })
    const result = analyzeHarPerformance([entry])
    expect(result.score).toBe(100)
    expect(result.totalIssues).toBe(1)
    expect(result.scoreImpactingIssues).toBe(0)
  })

  it('gives 100 score for fast, compressed entries', () => {
    const fastEntry = makeEntry({
      index: 0,
      status: 200,
      mimeType: 'application/json',
      transferSize: 5_000,
      timings: { wait: 50, dns: 5, ssl: 10, connect: 5, send: 1, receive: 5, blocked: 0 },
      responseHeaders: [{ name: 'content-encoding', value: 'br' }],
    })

    const result = analyzeHarPerformance([fastEntry])
    expect(result.totalIssues).toBe(0)
    expect(result.score).toBe(100)
  })

  it('exempts long-lived WebSockets from TTFB and latency penalties', () => {
    const wsEntry = makeEntry({
      index: 0,
      status: 101,
      mimeType: '',
      url: {
        protocol: 'ws',
        host: 'localhost',
        port: '5173',
        pathname: '/',
        search: '',
        full: 'ws://localhost:5173/',
      },
      time: 60_000,
      timings: { wait: 60_000, dns: 0, ssl: 0, connect: 0, send: 0, receive: 0, blocked: 0 },
    })

    const result = analyzeHarPerformance([wsEntry])
    expect(result.totalIssues).toBe(0)
    expect(result.ttfbIssuesCount).toBe(0)
    expect(result.score).toBe(100)
  })

  it('treats uncompressed text assets on localhost as info severity without score penalty', () => {
    const localAsset = makeEntry({
      index: 0,
      status: 200,
      mimeType: 'application/javascript',
      transferSize: 50_000,
      url: {
        protocol: 'http',
        host: 'localhost',
        port: '3000',
        pathname: '/src/main.tsx',
        search: '',
        full: 'http://localhost:3000/src/main.tsx',
      },
      timings: { wait: 20, dns: 0, ssl: 0, connect: 0, send: 1, receive: 5, blocked: 0 },
      responseHeaders: [{ name: 'content-type', value: 'application/javascript' }], // no compression
    })

    const result = analyzeHarPerformance([localAsset])
    expect(result.uncompressedCount).toBe(1)
    expect(result.highSeverityCount).toBe(0)
    expect(result.issues[0].severity).toBe('info')
    expect(result.scoreImpactingIssues).toBe(0)
    expect(result.score).toBe(100)
    expect(result.grade).toBe('A')
    expect(result.pillars).toBeDefined()
    expect(result.pillars.serverSpeed.score).toBe(100)
  })

  it('calculates proportional score for large archives without crashing to floor of 10', () => {
    const entries = []
    // 95 fast requests
    for (let i = 0; i < 95; i++) {
      entries.push(
        makeEntry({
          index: i,
          status: 200,
          mimeType: 'application/json',
          transferSize: 2000,
          time: 50,
          timings: { wait: 30, dns: 5, ssl: 10, connect: 5, send: 1, receive: 4, blocked: 0 },
          responseHeaders: [{ name: 'content-encoding', value: 'gzip' }],
        }),
      )
    }
    // 5 slow requests
    for (let i = 95; i < 100; i++) {
      entries.push(
        makeEntry({
          index: i,
          status: 200,
          mimeType: 'application/json',
          transferSize: 5000,
          time: 1200,
          timings: { wait: 1100, dns: 5, ssl: 10, connect: 5, send: 1, receive: 84, blocked: 0 },
          responseHeaders: [{ name: 'content-encoding', value: 'gzip' }],
        }),
      )
    }

    const result = analyzeHarPerformance(entries)
    // 95% of traffic is fast and compressed, score should reflect high health (Grade B or A), not 10!
    expect(result.score).toBeGreaterThanOrEqual(75)
    expect(result.grade).toMatch(/^[AB]$/)
    expect(result.pillars.serverSpeed.score).toBeGreaterThanOrEqual(90)
    expect(result.pillars.reliability.score).toBe(100)
  })
})
