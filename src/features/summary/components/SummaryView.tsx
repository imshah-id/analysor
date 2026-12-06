import { useMemo } from 'react'
import { BarChart3, CheckCircle2, CircleAlert, Lightbulb } from 'lucide-react'
import { jumpToFilter, loadFiles, selectEntry, useActiveHar, useCompareHar, useStore } from '../../../store'
import { formatClock, formatRelative, formatBytes, formatMs } from '../../../shared/lib/format'
import { analyzeHarPerformance } from '../lib/insights'
import { computeRoi } from '../lib/roi'
import { computeStats, NO_RESPONSE } from '../lib/stats'
import { downloadExecutiveReport } from '../lib/report'
import { Empty, Icon } from '../../../shared/ui/ui'
import { UploadButton } from '../../ingest/components/UploadButton'
import { RowList } from '../../../shared/ui/RowList'
import { ComparePanel } from './ComparePanel'
import { Breakout } from './Breakout'
import { MetricCards } from './MetricCards'
import { NoiseNoticeBanner } from './NoiseNoticeBanner'
import { cx } from '../../../shared/lib/cx'
import {
  detectPrimaryOrigin,
  filterNoise,
  countNoiseByType,
} from '../../../shared/lib/noise-filter.js'

export function SummaryView() {
  const active = useActiveHar()
  const compare = useCompareHar()
  const filterDevNoise = useStore((s) => s.filterDevNoise)
  const toggleDevNoise = useStore((s) => s.toggleDevNoise)

  const primaryOrigin = useMemo(
    () => (active ? detectPrimaryOrigin(active.har.entries) : null),
    [active],
  )

  const noiseCounts = useMemo(
    () => (active ? countNoiseByType(active.har.entries, primaryOrigin) : null),
    [active, primaryOrigin],
  )

  const analyzedEntries = useMemo(() => {
    if (!active) return []
    if (!filterDevNoise) return active.har.entries
    return filterNoise(active.har.entries, {}, primaryOrigin)
  }, [active, filterDevNoise, primaryOrigin])

  const stats = useMemo(
    () => (active ? computeStats(analyzedEntries) : null),
    [active, analyzedEntries],
  )

  const roi = useMemo(
    () => (active ? computeRoi(analyzedEntries) : null),
    [active, analyzedEntries],
  )

  const insights = useMemo(
    () => (active ? analyzeHarPerformance(analyzedEntries) : null),
    [active, analyzedEntries],
  )

  if (!active || !stats || !insights) {
    return (
      <Empty message="Load a HAR file to see the summary">
        <UploadButton label="Add HAR file" onSelect={loadFiles} />
      </Empty>
    )
  }
  const { har } = active
  const { scoreImpactingIssues } = insights
  const suggestions = insights.totalIssues - scoreImpactingIssues

  const jump = (group: string, key: string) => {
    switch (group) {
      case 'status':
        jumpToFilter({ status: key === NO_RESPONSE ? '0' : key[0] })
        break
      case 'method':
        jumpToFilter({ method: key === '(none)' ? '' : key })
        break
      case 'domain':
        jumpToFilter({ domain: key === '(none)' ? '' : key })
        break
      case 'type':
      case 'mime':
        jumpToFilter({ type: key === '(none)' ? '' : key })
        break
      default:
        jumpToFilter({ initiator: key === 'unknown' ? '' : key })
    }
  }

  return (
    <div role="tabpanel" id="tabpanel-summary" aria-labelledby="tab-summary" className="flex h-full flex-col overflow-y-auto">
      {/* Executive Actions & Performance Score Bar */}
      <div className="flex flex-wrap items-center justify-between border-b border-border bg-surface-2 px-3 py-2 shrink-0 gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={cx(
              'rounded-md px-2 py-0.5 font-mono text-xs font-bold border flex items-center gap-1.5',
              insights.grade === 'A'
                ? 'bg-ok/15 text-ok border-ok/30'
                : insights.grade === 'B'
                  ? 'bg-accent/15 text-accent border-accent/30'
                  : insights.grade === 'C'
                    ? 'bg-warn/15 text-warn border-warn/30'
                    : 'bg-err/15 text-err border-err/30',
            )}
            title={`Speed: ${insights.pillars.serverSpeed.score}/100 · Latency: ${insights.pillars.latencyProfile.score}/100 · Transfer: ${insights.pillars.transferEfficiency.score}/100 · Reliability: ${insights.pillars.reliability.score}/100`}
          >
            <span>Performance: {insights.score}/100</span>
            <span className="opacity-75 font-semibold">· Grade {insights.grade}</span>
          </span>
          <div className="hidden md:flex items-center gap-1 text-[11px] font-mono text-text-muted">
            <span
              className="px-1.5 py-0.5 rounded bg-surface border border-border/60 cursor-help"
              title={`${insights.pillars.serverSpeed.label} (${insights.pillars.serverSpeed.weight * 100}%): ${insights.pillars.serverSpeed.detail}`}
            >
              Speed {insights.pillars.serverSpeed.score}
            </span>
            <span
              className="px-1.5 py-0.5 rounded bg-surface border border-border/60 cursor-help"
              title={`${insights.pillars.latencyProfile.label} (${insights.pillars.latencyProfile.weight * 100}%): ${insights.pillars.latencyProfile.detail}`}
            >
              Latency {insights.pillars.latencyProfile.score}
            </span>
            <span
              className="px-1.5 py-0.5 rounded bg-surface border border-border/60 cursor-help"
              title={`${insights.pillars.transferEfficiency.label} (${insights.pillars.transferEfficiency.weight * 100}%): ${insights.pillars.transferEfficiency.detail}`}
            >
              Transfer {insights.pillars.transferEfficiency.score}
            </span>
            <span
              className="px-1.5 py-0.5 rounded bg-surface border border-border/60 cursor-help"
              title={`${insights.pillars.reliability.label} (${insights.pillars.reliability.weight * 100}%): ${insights.pillars.reliability.detail}`}
            >
              Reliability {insights.pillars.reliability.score}
            </span>
          </div>
          {scoreImpactingIssues > 0 && (
            <span className="text-xs text-text-dim flex items-center gap-1">
              <CircleAlert aria-hidden="true" className="h-3 w-3 text-warn" />
              {scoreImpactingIssues} scoring {scoreImpactingIssues === 1 ? 'issue' : 'issues'}
            </span>
          )}
          {suggestions > 0 && (
            <span className="text-xs text-text-dim flex items-center gap-1">
              <Lightbulb aria-hidden="true" className="h-3 w-3" />
              {suggestions} {suggestions === 1 ? 'suggestion' : 'suggestions'}
            </span>
          )}
          {insights.totalIssues === 0 && insights.score === 100 && (
            <span className="text-xs text-text-dim flex items-center gap-1">
              <CheckCircle2 aria-hidden="true" className="h-3 w-3 text-ok" />
              Optimal
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => downloadExecutiveReport(active, compare, { filterDevNoise })}
            className="btn-sm-accent h-7 px-3 text-xs font-semibold shadow-xs cursor-pointer flex items-center gap-1.5"
            title={
              filterDevNoise
                ? 'Export executive performance report (clean production traffic, dev noise filtered)'
                : 'Export executive performance report (all requests including dev noise)'
            }
          >
            <BarChart3 className="h-3.5 w-3.5" /> Executive Report
          </button>
        </div>
      </div>

      <div className="pt-2">
        {noiseCounts && (
          <NoiseNoticeBanner
            filterDevNoise={filterDevNoise}
            onToggle={toggleDevNoise}
            totalCount={active.har.entries.length}
            noiseCounts={noiseCounts}
          />
        )}
      </div>

      <MetricCards stats={stats} />

      {roi && roi.topRoiTargets.length > 0 && (
        <div className="mx-2 mb-2 p-3 rounded-lg border border-border bg-surface flex flex-col gap-2.5">
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <div className="flex items-center gap-2">
              <span className="text-base">🎯</span>
              <span className="text-xs font-bold text-text">High-ROI Optimization Targets</span>
              <span className="text-[10px] text-text-faint font-mono">
                (Median request: {formatMs(roi.medianDurationMs)})
              </span>
            </div>
            {roi.cumulativeSavingsMs > 0 && (
              <span className="text-[10.5px] font-mono font-semibold text-ok bg-ok/10 px-2 py-0.5 rounded border border-ok/20">
                ⚡ ~{formatMs(roi.cumulativeSavingsMs)} potential savings across top bottlenecks
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
            {roi.topRoiTargets.slice(0, 3).map((target) => (
              <button
                key={target.entryIndex}
                type="button"
                onClick={() => selectEntry(target.entryIndex)}
                className="text-left p-2 rounded-md bg-surface-2 hover:bg-surface-3 transition-colors border border-border/60 cursor-pointer flex flex-col gap-1"
                title={`${target.method} ${target.url}\nDuration: ${formatMs(target.durationMs)} · TTFB: ${formatMs(target.ttfbMs)} · Size: ${formatBytes(target.transferSize)}${target.potentialSavingsMs > 0 ? ` · Potential savings: ~${formatMs(target.potentialSavingsMs)}` : ''}\n${target.recommendation}`}
              >
                <div className="flex items-center justify-between gap-1 w-full">
                  <span className="font-mono text-[10px] text-text-dim truncate max-w-[70%]" title={target.url}>
                    {target.method} {target.url.replace(/^https?:\/\/[^/]+/, '') || '/'}
                  </span>
                  <span
                    className={cx(
                      'text-[9px] font-mono font-bold px-1.5 py-0.2 rounded border shrink-0',
                      target.roiScore >= 80
                        ? 'bg-err/15 text-err border-err/30'
                        : target.roiScore >= 50
                          ? 'bg-warn/15 text-warn border-warn/30'
                          : 'bg-ok/15 text-ok border-ok/30',
                    )}
                  >
                    ROI {target.roiScore}
                  </span>
                </div>
                <div className="flex items-center justify-between text-[9.5px] font-mono text-text-faint">
                  <span className="text-accent font-semibold">{formatMs(target.durationMs)}</span>
                  <span>{formatBytes(target.transferSize)}</span>
                </div>
              </button>
            ))}
          </div>

          {roi.quickWins.length > 0 && (
            <div className="text-[11px] text-text-dim flex items-center gap-1.5 pt-0.5 border-t border-border/40">
              <span className="text-amber-400 shrink-0">⚡</span>
              <span className="truncate">{roi.quickWins[0]}</span>
            </div>
          )}
        </div>
      )}

      {compare && compare.id !== active.id && (
        <div className="px-2 pb-1.5">
          <ComparePanel a={active} b={compare} />
        </div>
      )}

      <div className="flex items-center gap-2 border-y border-border bg-surface-2 px-2 py-1">
        <span className="text-[10.5px] text-text-faint font-mono">
          {har.pages.length} page(s) · {formatClock(har.startTime)} → {formatClock(har.endTime)} ·{' '}
          {formatRelative(har.endTime - startTimeHelper(har))} capture
        </span>
        {har.pages[0] && (
          <span className="truncate text-[10.5px] text-text-dim" title={har.pages[0].title}>
            {har.pages[0].title}
          </span>
        )}
        {stats.failed.length > 0 && (
          <span className="ml-auto flex items-center gap-1 text-[10.5px] text-err">
            <Icon name="info" className="h-3 w-3" />
            {stats.failed.length} request(s) failed
          </span>
        )}
      </div>

      <div className="grid grid-cols-1 gap-1.5 p-2 md:grid-cols-2 xl:grid-cols-3">
        <Breakout title="By status" stats={stats} group="status" onJump={(k) => jump('status', k)} />
        <Breakout title="By method" stats={stats} group="method" onJump={(k) => jump('method', k)} />
        <Breakout title="By domain" stats={stats} group="domain" onJump={(k) => jump('domain', k)} />
        <Breakout title="By resource type" stats={stats} group="type" onJump={(k) => jump('type', k)} />
        <Breakout title="By initiator" stats={stats} group="initiator" onJump={(k) => jump('initiator', k)} />
        <Breakout title="By MIME type" stats={stats} group="mime" onJump={(k) => jump('mime', k)} />
      </div>

      <div className="grid grid-cols-1 gap-0 border-t border-border md:grid-cols-2 md:divide-x divide-y md:divide-y-0 divide-border">
        <RowList
          title="Slowest requests"
          entries={stats.slowest}
          render={(e) => formatMs(e.time)}
          onSelect={selectEntry}
        />
        <RowList
          title="Largest responses"
          entries={stats.largest}
          render={(e) => formatBytes(e.transferSize)}
          onSelect={selectEntry}
        />
      </div>

      {stats.failed.length > 0 && (
        <div className="border-t border-border">
          <RowList
            title="Failed requests"
            entries={stats.failed}
            render={(e) => (e.error ? e.error : `${e.status} ${e.statusText}`)}
            onSelect={selectEntry}
          />
        </div>
      )}
      <div className="h-2" />
    </div>
  )
}

function startTimeHelper(har: { startTime: number }): number {
  return har.startTime
}
