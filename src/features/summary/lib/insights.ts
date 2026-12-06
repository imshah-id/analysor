import type { NormalizedEntry } from '../../../shared/types/har'
import { isLoopbackHost } from '../../../shared/lib/noise-filter.js'

export interface PerformanceIssue {
  entryIndex: number
  method: string
  url: string
  issueType: 'high_ttfb' | 'slow_dns' | 'slow_ssl' | 'uncompressed' | 'large_payload'
  severity: 'high' | 'medium' | 'info'
  title: string
  description: string
}

export interface PillarScore {
  score: number
  label: string
  weight: number
  detail: string
}

export interface PerformanceInsightResult {
  score: number
  grade: 'A' | 'B' | 'C' | 'F'
  pillars: {
    serverSpeed: PillarScore
    latencyProfile: PillarScore
    transferEfficiency: PillarScore
    reliability: PillarScore
  }
  totalIssues: number
  scoreImpactingIssues: number
  highSeverityCount: number
  ttfbIssuesCount: number
  uncompressedCount: number
  issues: PerformanceIssue[]
}

function isStreamOrWs(e: NormalizedEntry): boolean {
  return (
    e.status === 101 ||
    e.mimeType.toLowerCase().includes('event-stream') ||
    e.url.protocol === 'ws' ||
    e.url.protocol === 'wss' ||
    Boolean(e.raw?.request?.url?.startsWith('ws:')) ||
    Boolean(e.raw?.request?.url?.startsWith('wss:'))
  )
}

function interpolateScore(good: number, poor: number, val: number): number {
  if (val <= good) return 100
  if (val >= poor) return 0
  return Math.round(((poor - val) / (poor - good)) * 100)
}

function goodTtfbThreshold(isLoopback: boolean): number {
  return isLoopback ? 500 : 200
}

function isCompressedForScoring(contentEncoding: string): boolean {
  const encoding = contentEncoding.toLowerCase()
  return ['gzip', 'br', 'zstd', 'deflate'].some((coding) => encoding.includes(coding))
}

export function analyzeHarPerformance(entries: NormalizedEntry[]): PerformanceInsightResult {
  const issues: PerformanceIssue[] = []
  let highSeverityCount = 0
  let ttfbIssuesCount = 0
  let uncompressedCount = 0
  let scoreImpactingIssues = 0

  const httpEntries: NormalizedEntry[] = []

  for (const e of entries) {
    if (isStreamOrWs(e)) {
      continue
    }
    httpEntries.push(e)
    const isLoopback = isLoopbackHost(e.url.host)

    // 1. High TTFB check (> 300ms)
    if (e.timings.wait >= 300) {
      ttfbIssuesCount++
      if (e.timings.wait >= goodTtfbThreshold(isLoopback)) scoreImpactingIssues++
      const isExtreme = e.timings.wait >= 1000
      if (isExtreme) highSeverityCount++
      issues.push({
        entryIndex: e.index,
        method: e.method,
        url: e.url.full,
        issueType: 'high_ttfb',
        severity: isExtreme ? 'high' : 'medium',
        title: `High Server Wait (TTFB: ${Math.round(e.timings.wait)}ms)`,
        description: `Server took ${Math.round(e.timings.wait)}ms before sending the first byte of response.`,
      })
    }

    // 2. Slow DNS Resolution (> 50ms)
    if (e.timings.dns >= 50) {
      issues.push({
        entryIndex: e.index,
        method: e.method,
        url: e.url.full,
        issueType: 'slow_dns',
        severity: 'medium',
        title: `Slow DNS Resolution (${Math.round(e.timings.dns)}ms)`,
        description: `DNS lookup for ${e.url.host} took ${Math.round(e.timings.dns)}ms.`,
      })
    }

    // 3. Slow SSL Handshake (> 100ms)
    if (e.timings.ssl >= 100) {
      issues.push({
        entryIndex: e.index,
        method: e.method,
        url: e.url.full,
        issueType: 'slow_ssl',
        severity: 'medium',
        title: `Slow TLS / SSL Handshake (${Math.round(e.timings.ssl)}ms)`,
        description: `TLS handshake for ${e.url.host} took ${Math.round(e.timings.ssl)}ms.`,
      })
    }

    // 4. Uncompressed Text Assets (> 10KB without gzip/br)
    const isTextMime =
      e.mimeType.includes('json') ||
      e.mimeType.includes('javascript') ||
      e.mimeType.includes('css') ||
      e.mimeType.includes('html') ||
      e.mimeType.includes('text')

    const encodingHeader =
      e.responseHeaders.find((h) => h.name.toLowerCase() === 'content-encoding')?.value || ''
    const isCompressed =
      encodingHeader.includes('gzip') ||
      encodingHeader.includes('br') ||
      encodingHeader.includes('zstd')

    if (isTextMime && e.transferSize >= 10_000 && !isCompressed && e.status === 200) {
      const isLocalhost = isLoopback
      if (!isLoopback && !isCompressedForScoring(encodingHeader)) scoreImpactingIssues++
      // On localhost, dev servers intentionally disable compression for build performance
      const severity = isLocalhost ? 'info' : 'high'
      if (!isLocalhost) highSeverityCount++
      uncompressedCount++
      issues.push({
        entryIndex: e.index,
        method: e.method,
        url: e.url.full,
        issueType: 'uncompressed',
        severity,
        title: isLocalhost
          ? `Uncompressed Dev Asset (${Math.round(e.transferSize / 1024)} KB)`
          : `Uncompressed Asset (${Math.round(e.transferSize / 1024)} KB)`,
        description: isLocalhost
          ? `Text response of ${Math.round(e.transferSize / 1024)} KB served uncompressed (standard during local dev).`
          : `Text response of ${Math.round(e.transferSize / 1024)} KB is served without gzip or brotli compression.`,
      })
    }
  }

  // Handle empty or streaming-only captures
  if (httpEntries.length === 0) {
    return {
      score: 100,
      grade: 'A',
      pillars: {
        serverSpeed: {
          score: 100,
          label: 'Server Speed',
          weight: 0.4,
          detail: 'No standard HTTP transactions to evaluate',
        },
        latencyProfile: {
          score: 100,
          label: 'Latency Profile',
          weight: 0.25,
          detail: 'No standard HTTP transactions',
        },
        transferEfficiency: {
          score: 100,
          label: 'Transfer Efficiency',
          weight: 0.2,
          detail: 'No HTTP payloads transferred',
        },
        reliability: {
          score: 100,
          label: 'Reliability',
          weight: 0.15,
          detail: 'Zero network errors',
        },
      },
      totalIssues: issues.length,
      scoreImpactingIssues: 0,
      highSeverityCount,
      ttfbIssuesCount,
      uncompressedCount,
      issues,
    }
  }

  // --- PILLAR 1: Server Speed (40% weight) ---
  let goodTtfbCount = 0
  let tolerableTtfbCount = 0

  for (const e of httpEntries) {
    const isLoopback = isLoopbackHost(e.url.host)
    const goodThreshold = goodTtfbThreshold(isLoopback)
    const tolerableThreshold = isLoopback ? 2000 : 800
    const wait = Math.max(0, e.timings.wait)

    if (wait < goodThreshold) {
      goodTtfbCount++
    } else if (wait <= tolerableThreshold) {
      tolerableTtfbCount++
    }
  }

  const serverSpeedScore = Math.round(
    ((goodTtfbCount + tolerableTtfbCount * 0.5) / httpEntries.length) * 100,
  )
  const fastPct = Math.round((goodTtfbCount / httpEntries.length) * 100)
  const serverSpeedDetail = `${fastPct}% fast TTFB (<200ms), ${tolerableTtfbCount} tolerable`

  // --- PILLAR 2: Latency Profile (25% weight) ---
  const times = httpEntries.map((e) => e.time).sort((a, b) => a - b)
  const p50 = times.length ? times[Math.floor(times.length * 0.5)] ?? 0 : 0
  const p95 = times.length ? times[Math.floor(times.length * 0.95)] ?? 0 : 0

  const loopbackCount = httpEntries.filter((e) => isLoopbackHost(e.url.host)).length
  const isMajorityLoopback = loopbackCount > httpEntries.length / 2

  const p50Good = isMajorityLoopback ? 500 : 200
  const p50Poor = isMajorityLoopback ? 1500 : 600
  const p95Good = isMajorityLoopback ? 2500 : 1500
  const p95Poor = isMajorityLoopback ? 6000 : 4000

  const p50Score = interpolateScore(p50Good, p50Poor, p50)
  const p95Score = interpolateScore(p95Good, p95Poor, p95)
  const latencyScore = Math.round(p50Score * 0.6 + p95Score * 0.4)
  const latencyDetail = `p50: ${Math.round(p50)}ms · p95: ${Math.round(p95)}ms`

  // --- PILLAR 3: Transfer Efficiency (20% weight) ---
  let compressibleBytes = 0
  let compressedBytes = 0
  let oversizedCount = 0

  for (const e of httpEntries) {
    if (e.transferSize > 500_000) {
      oversizedCount++
    }

    const isText =
      e.mimeType.includes('json') ||
      e.mimeType.includes('javascript') ||
      e.mimeType.includes('css') ||
      e.mimeType.includes('html') ||
      e.mimeType.includes('text') ||
      e.mimeType.includes('xml')

    if (isText && e.transferSize >= 1000 && e.status === 200) {
      compressibleBytes += e.transferSize
      const isLoopback = isLoopbackHost(e.url.host)
      if (isLoopback) {
        // Dev server builds intentionally omit compression for HMR velocity
        compressedBytes += e.transferSize
      } else {
        const encoding =
          e.responseHeaders.find((h) => h.name.toLowerCase() === 'content-encoding')?.value || ''
        if (isCompressedForScoring(encoding)) {
          compressedBytes += e.transferSize
        }
      }
    }
  }

  const compressionScore =
    compressibleBytes > 0 ? Math.round((compressedBytes / compressibleBytes) * 100) : 100
  const oversizedRatio = oversizedCount / httpEntries.length
  const payloadScore = Math.max(0, Math.round(100 - oversizedRatio * 500))
  const transferScore = Math.round(compressionScore * 0.7 + payloadScore * 0.3)
  const transferDetail = `${compressionScore}% compressed text · ${oversizedCount} oversized (>500KB)`

  // --- PILLAR 4: Reliability (15% weight) ---
  let successCount = 0
  let evaluatedCount = 0

  for (const e of httpEntries) {
    if (e.status === 0 && !e.error) {
      // Aborted / cancelled request — not a server failure
      continue
    }
    evaluatedCount++
    if (e.status >= 200 && e.status < 400 && !e.error) {
      successCount++
    }
  }

  const reliabilityScore =
    evaluatedCount > 0 ? Math.round((successCount / evaluatedCount) * 100) : 100
  const reliabilityDetail = `${reliabilityScore}% success rate (${httpEntries.length - successCount} failed)`

  // --- COMPOSITE SCORE & GRADE ---
  const rawScore = Math.round(
    serverSpeedScore * 0.4 +
      latencyScore * 0.25 +
      transferScore * 0.2 +
      reliabilityScore * 0.15,
  )
  const score = Math.max(0, Math.min(100, rawScore))
  const grade: 'A' | 'B' | 'C' | 'F' =
    score >= 90 ? 'A' : score >= 75 ? 'B' : score >= 50 ? 'C' : 'F'

  return {
    score,
    grade,
    pillars: {
      serverSpeed: {
        score: serverSpeedScore,
        label: 'Server Speed',
        weight: 0.4,
        detail: serverSpeedDetail,
      },
      latencyProfile: {
        score: latencyScore,
        label: 'Latency Profile',
        weight: 0.25,
        detail: latencyDetail,
      },
      transferEfficiency: {
        score: transferScore,
        label: 'Transfer Efficiency',
        weight: 0.2,
        detail: transferDetail,
      },
      reliability: {
        score: reliabilityScore,
        label: 'Reliability',
        weight: 0.15,
        detail: reliabilityDetail,
      },
    },
    totalIssues: issues.length,
    scoreImpactingIssues: score === 100 ? 0 : scoreImpactingIssues,
    highSeverityCount,
    ttfbIssuesCount,
    uncompressedCount,
    issues,
  }
}
