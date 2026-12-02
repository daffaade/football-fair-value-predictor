import { useEffect, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { ChevronDown, RotateCcw } from 'lucide-react'
import { ErrorBanner } from '@/components/ErrorBanner'
import { ModelComparisonTable } from '@/components/ModelComparisonTable'
import { ShapChart } from '@/components/ShapChart'
import { SimulatorPlayerPicker } from '@/components/SimulatorPlayerPicker'
import { UncertaintySummary } from '@/components/UncertaintySummary'
import { ValuationBadge } from '@/components/ValuationBadge'
import {
  formatEurCompact,
  formatSignedEurCompact,
  formatSignedPct,
} from '@/lib/format'
import { formatLeague } from '@/lib/leagues'
import {
  metadataQueryOptions,
  playerPredictQueryOptions,
  simulatePredictQueryOptions,
} from '@/lib/queries'
import { parseNumber } from '@/lib/search-params'
import type {
  MetadataResponse,
  PlayerFeatures,
  PlayerRecord,
  PredictRequest,
  PredictResponse,
} from '@/lib/types'

interface SimulatorSearch {
  playerId?: number
}

type NumericFeatureKey = Exclude<
  keyof PlayerFeatures,
  'position' | 'foot' | 'league_group' | 'is_top5_league'
>

interface SliderFieldConfig {
  key: NumericFeatureKey
  label: string
  min: number
  sliderMax: number
  inputMax?: number
  step: number
}

interface AdvancedNumericConfig {
  key: NumericFeatureKey
  label: string
  min: number
  max?: number
}

type ScenarioId = 'expiring-contract' | 'breakout-form' | 'top5-move' | 'older-3y'

interface ScenarioPreset {
  id: ScenarioId
  label: string
  description: string
  buildPatch: (baseline: PlayerFeatures) => Partial<PlayerFeatures>
}

const TOP5_LEAGUE_CODES = new Set(['GB1', 'ES1', 'IT1', 'L1', 'FR1'])

const FEATURE_KEYS: ReadonlyArray<keyof PlayerFeatures> = [
  'age',
  'height_in_cm',
  'contract_months_left',
  'total_minutes',
  'minutes_per_match',
  'goals_per_90',
  'assists_per_90',
  'yellow_cards_per_90',
  'red_cards_per_90',
  'international_caps',
  'cl_appearances',
  'el_appearances',
  'is_top5_league',
  'club_national_team_players',
  'club_stadium_seats',
  'club_foreigners_pct',
  'recent_minutes',
  'recent_goals_per_90',
  'recent_assists_per_90',
  'recent_cl_appearances',
  'position',
  'foot',
  'league_group',
]

const ADVANCED_FEATURE_KEYS: ReadonlyArray<keyof PlayerFeatures> = [
  'height_in_cm',
  'foot',
  'total_minutes',
  'minutes_per_match',
  'goals_per_90',
  'assists_per_90',
  'yellow_cards_per_90',
  'red_cards_per_90',
  'international_caps',
  'el_appearances',
  'club_stadium_seats',
  'club_foreigners_pct',
]

const SCENARIO_PRESETS: readonly ScenarioPreset[] = [
  {
    id: 'expiring-contract',
    label: 'Expiring Contract (6m)',
    description: 'Set contract left to 6 months',
    buildPatch: () => ({ contract_months_left: 6 }),
  },
  {
    id: 'breakout-form',
    label: 'Breakout Form',
    description: 'Boost recent minutes, goals/90 & assists/90',
    buildPatch: (baseline) => ({
      recent_minutes: Math.max(baseline.recent_minutes + 600, 2400),
      recent_goals_per_90: Number(
        (baseline.recent_goals_per_90 + 0.25).toFixed(2),
      ),
      recent_assists_per_90: Number(
        (baseline.recent_assists_per_90 + 0.15).toFixed(2),
      ),
    }),
  },
  {
    id: 'top5-move',
    label: 'Move to Top-5 Club',
    description: 'Top-5 league, stronger squad & recent CL exposure',
    buildPatch: (baseline) => ({
      is_top5_league: 1,
      league_group: TOP5_LEAGUE_CODES.has(baseline.league_group)
        ? baseline.league_group
        : 'GB1',
      club_national_team_players: Math.max(
        baseline.club_national_team_players,
        12,
      ),
      recent_cl_appearances: Math.max(baseline.recent_cl_appearances, 6),
    }),
  },
  {
    id: 'older-3y',
    label: '+3 Years Older',
    description: 'Age player forward by 3 years',
    buildPatch: (baseline) => ({
      age: Math.min(55, Math.round(baseline.age + 3)),
    }),
  },
]

const PROFILE_SLIDERS: readonly SliderFieldConfig[] = [
  {
    key: 'age',
    label: 'Age (yrs)',
    min: 14,
    sliderMax: 45,
    inputMax: 55,
    step: 1,
  },
  {
    key: 'contract_months_left',
    label: 'Contract Left (months)',
    min: 0,
    sliderMax: 84,
    step: 1,
  },
]

const RECENT_FORM_SLIDERS: readonly SliderFieldConfig[] = [
  {
    key: 'recent_minutes',
    label: 'Recent Minutes',
    min: 0,
    sliderMax: 4500,
    step: 90,
  },
  {
    key: 'recent_goals_per_90',
    label: 'Recent Goals / 90',
    min: 0,
    sliderMax: 1.5,
    step: 0.05,
  },
  {
    key: 'recent_assists_per_90',
    label: 'Recent Assists / 90',
    min: 0,
    sliderMax: 1.0,
    step: 0.05,
  },
  {
    key: 'recent_cl_appearances',
    label: 'Recent CL Apps',
    min: 0,
    sliderMax: 15,
    step: 1,
  },
]

const CLUB_CONTEXT_SLIDERS: readonly SliderFieldConfig[] = [
  {
    key: 'club_national_team_players',
    label: 'Club Intl Players',
    min: 0,
    sliderMax: 25,
    step: 1,
  },
  {
    key: 'cl_appearances',
    label: 'CL Appearances',
    min: 0,
    sliderMax: 150,
    step: 1,
  },
]

const ADVANCED_CAREER_FIELDS: readonly AdvancedNumericConfig[] = [
  { key: 'height_in_cm', label: 'Height (cm)', min: 120, max: 230 },
  { key: 'total_minutes', label: 'Career Minutes', min: 0 },
  { key: 'minutes_per_match', label: 'Minutes / Match', min: 0, max: 120 },
  { key: 'goals_per_90', label: 'Goals / 90', min: 0 },
  { key: 'assists_per_90', label: 'Assists / 90', min: 0 },
  { key: 'yellow_cards_per_90', label: 'Yellow Cards / 90', min: 0 },
  { key: 'red_cards_per_90', label: 'Red Cards / 90', min: 0 },
  { key: 'international_caps', label: 'International Caps', min: 0 },
  { key: 'el_appearances', label: 'EL Appearances', min: 0 },
  { key: 'club_stadium_seats', label: 'Club Stadium Seats', min: 0 },
  { key: 'club_foreigners_pct', label: 'Club Foreigners (%)', min: 0, max: 100 },
]

function buildDefaultFeatures(metadata: MetadataResponse): PlayerFeatures {
  const med = (key: string, fallback: number): number => {
    const val = metadata.feature_ranges[key]?.median
    return val !== undefined && Number.isFinite(val)
      ? Number(val.toFixed(2))
      : fallback
  }

  const defaultLeague =
    metadata.categorical_options.league_group?.[0] ?? 'Other'

  return {
    age: Math.round(med('age', 24)),
    height_in_cm: Math.round(med('height_in_cm', 181)),
    contract_months_left: Math.round(med('contract_months_left', 24)),
    total_minutes: Math.round(med('total_minutes', 5000)),
    minutes_per_match: med('minutes_per_match', 70),
    goals_per_90: med('goals_per_90', 0.15),
    assists_per_90: med('assists_per_90', 0.1),
    yellow_cards_per_90: med('yellow_cards_per_90', 0.15),
    red_cards_per_90: med('red_cards_per_90', 0.01),
    international_caps: Math.round(med('international_caps', 2)),
    cl_appearances: Math.round(med('cl_appearances', 0)),
    el_appearances: Math.round(med('el_appearances', 0)),
    is_top5_league: Math.round(med('is_top5_league', 1)) === 1 ? 1 : 0,
    club_national_team_players: Math.round(
      med('club_national_team_players', 5),
    ),
    club_stadium_seats: Math.round(med('club_stadium_seats', 35000)),
    club_foreigners_pct: med('club_foreigners_pct', 45),
    recent_minutes: Math.round(med('recent_minutes', 1500)),
    recent_goals_per_90: med('recent_goals_per_90', 0.15),
    recent_assists_per_90: med('recent_assists_per_90', 0.1),
    recent_cl_appearances: Math.round(med('recent_cl_appearances', 0)),
    position: metadata.categorical_options.position?.[0] ?? 'Midfield',
    foot: metadata.categorical_options.foot?.[0] ?? 'right',
    league_group: defaultLeague,
  }
}

function extractPlayerFeatures(player: PlayerFeatures): PlayerFeatures {
  return {
    age: player.age,
    height_in_cm: player.height_in_cm,
    contract_months_left: player.contract_months_left,
    total_minutes: player.total_minutes,
    minutes_per_match: player.minutes_per_match,
    goals_per_90: player.goals_per_90,
    assists_per_90: player.assists_per_90,
    yellow_cards_per_90: player.yellow_cards_per_90,
    red_cards_per_90: player.red_cards_per_90,
    international_caps: player.international_caps,
    cl_appearances: player.cl_appearances,
    el_appearances: player.el_appearances,
    is_top5_league: player.is_top5_league,
    club_national_team_players: player.club_national_team_players,
    club_stadium_seats: player.club_stadium_seats,
    club_foreigners_pct: player.club_foreigners_pct,
    recent_minutes: player.recent_minutes,
    recent_goals_per_90: player.recent_goals_per_90,
    recent_assists_per_90: player.recent_assists_per_90,
    recent_cl_appearances: player.recent_cl_appearances,
    position: player.position,
    foot: player.foot,
    league_group: player.league_group,
  }
}

function arePayloadsEqual(a: PredictRequest, b: PredictRequest): boolean {
  for (const key of FEATURE_KEYS) {
    if (a[key] !== b[key]) {
      return false
    }
  }
  return (
    (a.actual_market_value_eur ?? null) ===
      (b.actual_market_value_eur ?? null) &&
    (a.fair_margin_pct ?? 10) === (b.fair_margin_pct ?? 10) &&
    Boolean(a.include_shap) === Boolean(b.include_shap)
  )
}

function roundDisplay(value: number): number {
  if (!Number.isFinite(value) || Number.isInteger(value)) {
    return value
  }
  const decimals = String(value).split('.')[1]?.length ?? 0
  if (decimals <= 3) {
    return value
  }
  const places = Math.abs(value) > 0 && Math.abs(value) < 0.1 ? 3 : 2
  return Number(value.toFixed(places))
}

function formatNumericHint(value: number): string {
  const rounded = roundDisplay(value)
  return Number.isInteger(rounded) ? rounded.toLocaleString() : String(rounded)
}

interface DraftNumberInputProps {
  id?: string
  value: number | undefined
  min?: number
  max?: number
  placeholder?: string
  allowEmpty?: boolean
  className?: string
  ariaLabel?: string
  onCommit: (next: number | undefined) => void
}

function DraftNumberInput({
  id,
  value,
  min,
  max,
  placeholder,
  allowEmpty = false,
  className,
  ariaLabel,
  onCommit,
}: DraftNumberInputProps) {
  const toDisplay = (v: number | undefined) =>
    v === undefined ? '' : String(roundDisplay(v))

  const [draft, setDraft] = useState(() => toDisplay(value))
  const [prevValue, setPrevValue] = useState(value)
  const [isFocused, setIsFocused] = useState(false)

  if (value !== prevValue) {
    setPrevValue(value)
    const trimmed = draft.trim()
    const parsedDraft = trimmed === '' ? undefined : Number(trimmed)
    if (!isFocused || parsedDraft !== value) {
      setDraft(toDisplay(value))
    }
  }

  const handleChange = (raw: string) => {
    setDraft(raw)
    const trimmed = raw.trim()

    if (trimmed === '') {
      if (allowEmpty) {
        onCommit(undefined)
      }
      return
    }

    const parsed = Number(trimmed)
    if (!Number.isFinite(parsed)) {
      return
    }
    if (min !== undefined && parsed < min) {
      return
    }
    if (max !== undefined && parsed > max) {
      return
    }
    onCommit(parsed)
  }

  const handleBlur = () => {
    setIsFocused(false)
    setDraft(toDisplay(value))
  }

  return (
    <input
      id={id}
      type="number"
      step="any"
      min={min}
      max={max}
      placeholder={placeholder}
      aria-label={ariaLabel}
      value={draft}
      onFocus={() => setIsFocused(true)}
      onChange={(e) => handleChange(e.target.value)}
      onBlur={handleBlur}
      className={className}
    />
  )
}

interface ModifiedBadgeProps {
  isModified: boolean
  baselineLabel: string
}

function ModifiedBadge({ isModified, baselineLabel }: ModifiedBadgeProps) {
  if (!isModified) {
    return null
  }
  return (
    <span className="inline-flex items-center gap-1 text-[10px] font-medium text-amber-700">
      <span
        aria-hidden="true"
        className="h-1.5 w-1.5 rounded-full bg-amber-500"
      />
      <span>was {baselineLabel}</span>
    </span>
  )
}

interface SliderLeverRowProps {
  config: SliderFieldConfig
  value: number
  baselineValue: number
  onChange: (next: number) => void
}

function SliderLeverRow({
  config,
  value,
  baselineValue,
  onChange,
}: SliderLeverRowProps) {
  const isModified = value !== baselineValue
  const effectiveSliderMax = Math.max(config.sliderMax, baselineValue, value)

  return (
    <div
      className={`rounded border p-2.5 transition-colors ${
        isModified
          ? 'border-amber-300 bg-amber-50/40'
          : 'border-neutral-200 bg-neutral-50/50'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label
          htmlFor={`sim-${config.key}`}
          className="text-xs font-medium text-neutral-800"
        >
          {config.label}
        </label>
        <ModifiedBadge
          isModified={isModified}
          baselineLabel={formatNumericHint(baselineValue)}
        />
      </div>

      <div className="mt-2 flex items-center gap-3">
        <input
          type="range"
          min={config.min}
          max={effectiveSliderMax}
          step={config.step}
          value={value}
          aria-label={`${config.label} slider`}
          onChange={(e) => onChange(Number(e.target.value))}
          className="h-1.5 w-full cursor-pointer accent-neutral-900"
        />
        <DraftNumberInput
          id={`sim-${config.key}`}
          value={value}
          min={config.min}
          max={config.inputMax}
          onCommit={(next) => {
            if (next !== undefined) {
              onChange(next)
            }
          }}
          className="w-20 shrink-0 rounded border border-neutral-300 bg-white px-2 py-1 text-right text-sm tabular-nums text-neutral-900 focus:border-neutral-500 focus:outline-none"
        />
      </div>
    </div>
  )
}

interface SimulatorWorkspaceProps {
  metadata: MetadataResponse
  initialFeatures: PlayerFeatures
  initialActualValueEur: number | null
  prefilledPlayer: PlayerRecord | null
  initialPlayerPrediction: PredictResponse | null
  onSelectPlayer: (playerId: number) => void
  onClearPrefill: () => void
}

function SimulatorWorkspace({
  metadata,
  initialFeatures,
  initialActualValueEur,
  prefilledPlayer,
  initialPlayerPrediction,
  onSelectPlayer,
  onClearPrefill,
}: SimulatorWorkspaceProps) {
  const [features, setFeatures] = useState<PlayerFeatures>(initialFeatures)
  const [actualMarketValue, setActualMarketValue] = useState<
    number | undefined
  >(initialActualValueEur ?? undefined)
  const [fairMarginPct, setFairMarginPct] = useState<number>(10)
  const [activeScenario, setActiveScenario] = useState<ScenarioId | null>(null)
  const [showAdvanced, setShowAdvanced] = useState<boolean>(false)

  const normalizedInitialActual =
    initialActualValueEur !== null && initialActualValueEur >= 0.01
      ? initialActualValueEur
      : null
  const normalizedCurrentActual =
    actualMarketValue !== undefined && actualMarketValue >= 0.01
      ? actualMarketValue
      : null

  const baselinePayload = useMemo<PredictRequest>(
    () => ({
      ...initialFeatures,
      actual_market_value_eur: normalizedInitialActual,
      fair_margin_pct: 10,
      include_shap: true,
    }),
    [initialFeatures, normalizedInitialActual],
  )

  const currentPayload = useMemo<PredictRequest>(
    () => ({
      ...features,
      actual_market_value_eur: normalizedCurrentActual,
      fair_margin_pct: fairMarginPct,
      include_shap: true,
    }),
    [features, normalizedCurrentActual, fairMarginPct],
  )

  const [debouncedPayload, setDebouncedPayload] =
    useState<PredictRequest>(currentPayload)

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedPayload(currentPayload)
    }, 300)
    return () => window.clearTimeout(timer)
  }, [currentPayload])

  const baselineQuery = useQuery({
    ...simulatePredictQueryOptions(baselinePayload),
    enabled: initialPlayerPrediction === null,
  })

  const isDebouncedBaseline = arePayloadsEqual(
    debouncedPayload,
    baselinePayload,
  )
  const simulatedQuery = useQuery({
    ...simulatePredictQueryOptions(debouncedPayload),
    enabled: !(isDebouncedBaseline && initialPlayerPrediction !== null),
  })

  const baselinePrediction =
    initialPlayerPrediction ?? baselineQuery.data ?? null

  const activePrediction =
    (isDebouncedBaseline && initialPlayerPrediction
      ? initialPlayerPrediction
      : simulatedQuery.data) ??
    baselinePrediction

  const isPendingDebounce = !arePayloadsEqual(currentPayload, debouncedPayload)
  const isUpdating =
    isPendingDebounce ||
    simulatedQuery.isFetching ||
    (initialPlayerPrediction === null && baselineQuery.isFetching)

  const modifiedFeatureCount = useMemo(
    () =>
      FEATURE_KEYS.reduce(
        (count, key) =>
          features[key] !== initialFeatures[key] ? count + 1 : count,
        0,
      ),
    [features, initialFeatures],
  )

  const isActualModified = normalizedCurrentActual !== normalizedInitialActual
  const isMarginModified = fairMarginPct !== 10

  const advancedModifiedCount = useMemo(() => {
    const featureCount = ADVANCED_FEATURE_KEYS.reduce(
      (count, key) =>
        features[key] !== initialFeatures[key] ? count + 1 : count,
      0,
    )
    return (
      featureCount + (isActualModified ? 1 : 0) + (isMarginModified ? 1 : 0)
    )
  }, [features, initialFeatures, isActualModified, isMarginModified])

  const totalModifiedCount =
    modifiedFeatureCount +
    (isActualModified ? 1 : 0) +
    (isMarginModified ? 1 : 0)

  const updateFeature = <K extends keyof PlayerFeatures>(
    key: K,
    next: PlayerFeatures[K],
  ) => {
    setActiveScenario(null)
    setFeatures((prev) => ({
      ...prev,
      [key]: next,
    }))
  }

  const handleLeagueChange = (nextLeague: string) => {
    setActiveScenario(null)
    setFeatures((prev) => ({
      ...prev,
      league_group: nextLeague,
      is_top5_league: TOP5_LEAGUE_CODES.has(nextLeague) ? 1 : 0,
    }))
  }

  const handleApplyScenario = (preset: ScenarioPreset) => {
    if (activeScenario === preset.id) {
      setFeatures(initialFeatures)
      setActiveScenario(null)
      return
    }
    setFeatures({
      ...initialFeatures,
      ...preset.buildPatch(initialFeatures),
    })
    setActiveScenario(preset.id)
  }

  const handleResetAll = () => {
    setFeatures(initialFeatures)
    setActualMarketValue(initialActualValueEur ?? undefined)
    setFairMarginPct(10)
    setActiveScenario(null)
    setDebouncedPayload(baselinePayload)
  }

  const positions = metadata.categorical_options.position ?? []
  const feet = metadata.categorical_options.foot ?? []
  const leagues = metadata.categorical_options.league_group ?? []

  const baselineEur = baselinePrediction?.predicted_value_eur ?? null
  const simulatedEur = activePrediction?.predicted_value_eur ?? null
  const deltaEur =
    baselineEur !== null && simulatedEur !== null
      ? simulatedEur - baselineEur
      : null
  const deltaPct =
    baselineEur !== null && baselineEur > 0 && deltaEur !== null
      ? (deltaEur / baselineEur) * 100
      : null
  const showDeltaBanner =
    deltaEur !== null &&
    (modifiedFeatureCount > 0 || Math.abs(deltaEur) >= 1)

  const predictionError = simulatedQuery.isError
    ? simulatedQuery.error
    : baselineQuery.isError
      ? baselineQuery.error
      : null

  return (
    <div className="space-y-4">
      {/* Top Control Bar: Player Loader + Quick What-If Scenario Pills */}
      <div className="space-y-3 rounded border border-neutral-300 bg-white p-3.5">
        <SimulatorPlayerPicker
          prefilledPlayer={prefilledPlayer}
          onSelectPlayer={onSelectPlayer}
          onClearPrefill={onClearPrefill}
        />

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-neutral-200 pt-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-neutral-500">
              Quick Scenarios
            </span>
            {SCENARIO_PRESETS.map((preset) => {
              const isActive = activeScenario === preset.id
              return (
                <button
                  key={preset.id}
                  type="button"
                  title={preset.description}
                  aria-pressed={isActive}
                  onClick={() => handleApplyScenario(preset)}
                  className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                    isActive
                      ? 'border-neutral-900 bg-neutral-900 text-white'
                      : 'border-neutral-300 bg-white text-neutral-800 hover:bg-neutral-100'
                  }`}
                >
                  {preset.label}
                </button>
              )
            })}
          </div>

          <button
            type="button"
            disabled={totalModifiedCount === 0}
            onClick={handleResetAll}
            className="inline-flex items-center gap-1.5 rounded border border-neutral-300 bg-white px-2.5 py-1 text-xs font-medium text-neutral-700 hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Reset All ({totalModifiedCount})</span>
          </button>
        </div>
      </div>

      {/* Main Split: Two-Tier Inputs (Left) + Sticky Live Output (Right) */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="space-y-4 lg:col-span-7">
          {/* Tier 1: Key Value Drivers */}
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold uppercase tracking-wide text-neutral-700">
                Key Value Drivers
              </h2>
              <span className="text-[11px] text-neutral-500">
                Live prediction updates automatically as you adjust levers
              </span>
            </div>

            {/* Profile & Contract */}
            <section className="rounded border border-neutral-300 bg-white p-3.5">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-neutral-700">
                Profile &amp; Contract
              </h3>
              <div className="mt-3 space-y-3">
                <div
                  className={`rounded border p-2.5 ${
                    features.position !== initialFeatures.position
                      ? 'border-amber-300 bg-amber-50/40'
                      : 'border-neutral-200 bg-neutral-50/50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="sim-position"
                      className="text-xs font-medium text-neutral-800"
                    >
                      Position
                    </label>
                    <ModifiedBadge
                      isModified={features.position !== initialFeatures.position}
                      baselineLabel={initialFeatures.position}
                    />
                  </div>
                  <select
                    id="sim-position"
                    value={features.position}
                    onChange={(e) => updateFeature('position', e.target.value)}
                    className="mt-1.5 w-full rounded border border-neutral-300 bg-white px-2.5 py-1.5 text-sm text-neutral-900 focus:border-neutral-500 focus:outline-none"
                  >
                    {positions.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {PROFILE_SLIDERS.map((field) => (
                    <SliderLeverRow
                      key={field.key}
                      config={field}
                      value={features[field.key]}
                      baselineValue={initialFeatures[field.key]}
                      onChange={(next) => updateFeature(field.key, next)}
                    />
                  ))}
                </div>
              </div>
            </section>

            {/* Recent Form */}
            <section className="rounded border border-neutral-300 bg-white p-3.5">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-neutral-700">
                Recent Form
              </h3>
              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                {RECENT_FORM_SLIDERS.map((field) => (
                  <SliderLeverRow
                    key={field.key}
                    config={field}
                    value={features[field.key]}
                    baselineValue={initialFeatures[field.key]}
                    onChange={(next) => updateFeature(field.key, next)}
                  />
                ))}
              </div>
            </section>

            {/* Club & League Context */}
            <section className="rounded border border-neutral-300 bg-white p-3.5">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-neutral-700">
                Club &amp; League Context
              </h3>
              <div className="mt-3 space-y-3">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div
                    className={`rounded border p-2.5 ${
                      features.league_group !== initialFeatures.league_group
                        ? 'border-amber-300 bg-amber-50/40'
                        : 'border-neutral-200 bg-neutral-50/50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor="sim-league_group"
                        className="text-xs font-medium text-neutral-800"
                      >
                        League Group
                      </label>
                      <ModifiedBadge
                        isModified={
                          features.league_group !== initialFeatures.league_group
                        }
                        baselineLabel={formatLeague(
                          initialFeatures.league_group,
                        )}
                      />
                    </div>
                    <select
                      id="sim-league_group"
                      value={features.league_group}
                      onChange={(e) => handleLeagueChange(e.target.value)}
                      className="mt-1.5 w-full rounded border border-neutral-300 bg-white px-2.5 py-1.5 text-sm text-neutral-900 focus:border-neutral-500 focus:outline-none"
                    >
                      {leagues.map((opt) => (
                        <option key={opt} value={opt}>
                          {formatLeague(opt)}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div
                    className={`rounded border p-2.5 ${
                      features.is_top5_league !== initialFeatures.is_top5_league
                        ? 'border-amber-300 bg-amber-50/40'
                        : 'border-neutral-200 bg-neutral-50/50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        id="sim-top5-label"
                        className="text-xs font-medium text-neutral-800"
                      >
                        Top-5 League
                      </span>
                      <ModifiedBadge
                        isModified={
                          features.is_top5_league !==
                          initialFeatures.is_top5_league
                        }
                        baselineLabel={
                          initialFeatures.is_top5_league === 1 ? 'Yes' : 'No'
                        }
                      />
                    </div>
                    <div
                      role="group"
                      aria-labelledby="sim-top5-label"
                      className="mt-1.5 grid grid-cols-2 gap-1 rounded border border-neutral-300 bg-neutral-100 p-0.5"
                    >
                      <button
                        type="button"
                        aria-pressed={features.is_top5_league === 1}
                        onClick={() => updateFeature('is_top5_league', 1)}
                        className={`rounded px-2 py-1 text-xs font-medium transition-colors ${
                          features.is_top5_league === 1
                            ? 'bg-neutral-900 text-white shadow-xs'
                            : 'text-neutral-700 hover:text-neutral-900'
                        }`}
                      >
                        Yes
                      </button>
                      <button
                        type="button"
                        aria-pressed={features.is_top5_league === 0}
                        onClick={() => updateFeature('is_top5_league', 0)}
                        className={`rounded px-2 py-1 text-xs font-medium transition-colors ${
                          features.is_top5_league === 0
                            ? 'bg-neutral-900 text-white shadow-xs'
                            : 'text-neutral-700 hover:text-neutral-900'
                        }`}
                      >
                        No
                      </button>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {CLUB_CONTEXT_SLIDERS.map((field) => (
                    <SliderLeverRow
                      key={field.key}
                      config={field}
                      value={features[field.key]}
                      baselineValue={initialFeatures[field.key]}
                      onChange={(next) => updateFeature(field.key, next)}
                    />
                  ))}
                </div>
              </div>
            </section>
          </div>

          {/* Tier 2: Collapsible Advanced Attributes */}
          <section className="rounded border border-neutral-300 bg-white">
            <button
              type="button"
              aria-expanded={showAdvanced}
              aria-controls="sim-advanced-panel"
              onClick={() => setShowAdvanced((prev) => !prev)}
              className="flex w-full items-center justify-between gap-3 px-3.5 py-3 text-left hover:bg-neutral-50"
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold uppercase tracking-wide text-neutral-800">
                  Advanced Attributes &amp; Valuation Settings
                </span>
                {advancedModifiedCount > 0 ? (
                  <span className="rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                    {advancedModifiedCount} modified
                  </span>
                ) : (
                  <span className="text-[11px] text-neutral-500">
                    12 secondary features + gap comparison
                  </span>
                )}
              </div>
              <ChevronDown
                aria-hidden="true"
                className={`h-4 w-4 shrink-0 text-neutral-500 transition-transform duration-150 ${
                  showAdvanced ? 'rotate-180' : ''
                }`}
              />
            </button>

            {showAdvanced ? (
              <div
                id="sim-advanced-panel"
                className="space-y-4 border-t border-neutral-200 p-3.5"
              >
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  {/* Preferred Foot */}
                  <div
                    className={`rounded border p-2 ${
                      features.foot !== initialFeatures.foot
                        ? 'border-amber-300 bg-amber-50/40'
                        : 'border-neutral-200 bg-neutral-50/50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <label
                        htmlFor="sim-foot"
                        className="text-[11px] font-medium text-neutral-700"
                      >
                        Preferred Foot
                      </label>
                      <ModifiedBadge
                        isModified={features.foot !== initialFeatures.foot}
                        baselineLabel={initialFeatures.foot}
                      />
                    </div>
                    <select
                      id="sim-foot"
                      value={features.foot}
                      onChange={(e) => updateFeature('foot', e.target.value)}
                      className="mt-1 w-full rounded border border-neutral-300 bg-white px-2 py-1 text-sm text-neutral-900 focus:border-neutral-500 focus:outline-none"
                    >
                      {feet.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  </div>

                  {ADVANCED_CAREER_FIELDS.map((field) => {
                    const isModified =
                      features[field.key] !== initialFeatures[field.key]
                    return (
                      <div
                        key={field.key}
                        className={`rounded border p-2 ${
                          isModified
                            ? 'border-amber-300 bg-amber-50/40'
                            : 'border-neutral-200 bg-neutral-50/50'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-1">
                          <label
                            htmlFor={`sim-${field.key}`}
                            className="text-[11px] font-medium text-neutral-700"
                          >
                            {field.label}
                          </label>
                          <ModifiedBadge
                            isModified={isModified}
                            baselineLabel={formatNumericHint(
                              initialFeatures[field.key],
                            )}
                          />
                        </div>
                        <DraftNumberInput
                          id={`sim-${field.key}`}
                          value={features[field.key]}
                          min={field.min}
                          max={field.max}
                          onCommit={(next) => {
                            if (next !== undefined) {
                              updateFeature(field.key, next)
                            }
                          }}
                          className="mt-1 w-full rounded border border-neutral-300 bg-white px-2 py-1 text-sm tabular-nums text-neutral-900 focus:border-neutral-500 focus:outline-none"
                        />
                      </div>
                    )
                  })}
                </div>

                {/* Optional Valuation Comparison */}
                <div className="border-t border-neutral-200 pt-3">
                  <h3 className="text-[11px] font-semibold uppercase tracking-wide text-neutral-600">
                    Valuation Comparison (Optional)
                  </h3>
                  <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div
                      className={`rounded border p-2 ${
                        isActualModified
                          ? 'border-amber-300 bg-amber-50/40'
                          : 'border-neutral-200 bg-neutral-50/50'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1">
                        <label
                          htmlFor="sim-actual-eur"
                          className="text-[11px] font-medium text-neutral-700"
                        >
                          Actual Market Value (€)
                        </label>
                        <ModifiedBadge
                          isModified={isActualModified}
                          baselineLabel={
                            initialActualValueEur !== null
                              ? formatEurCompact(initialActualValueEur)
                              : 'blank'
                          }
                        />
                      </div>
                      <DraftNumberInput
                        id="sim-actual-eur"
                        value={actualMarketValue}
                        min={0.01}
                        allowEmpty
                        placeholder="Leave blank to skip gap check"
                        onCommit={(next) => setActualMarketValue(next)}
                        className="mt-1 w-full rounded border border-neutral-300 bg-white px-2 py-1 text-sm tabular-nums text-neutral-900 placeholder:text-neutral-400 focus:border-neutral-500 focus:outline-none"
                      />
                    </div>

                    <div
                      className={`rounded border p-2 ${
                        isMarginModified
                          ? 'border-amber-300 bg-amber-50/40'
                          : 'border-neutral-200 bg-neutral-50/50'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1">
                        <label
                          htmlFor="sim-margin"
                          className="text-[11px] font-medium text-neutral-700"
                        >
                          Fair Margin (%)
                        </label>
                        <ModifiedBadge
                          isModified={isMarginModified}
                          baselineLabel="10%"
                        />
                      </div>
                      <DraftNumberInput
                        id="sim-margin"
                        value={fairMarginPct}
                        min={0}
                        max={100}
                        onCommit={(next) => {
                          if (next !== undefined) {
                            setFairMarginPct(next)
                          }
                        }}
                        className="mt-1 w-full rounded border border-neutral-300 bg-white px-2 py-1 text-sm tabular-nums text-neutral-900 focus:border-neutral-500 focus:outline-none"
                      />
                    </div>
                  </div>
                </div>
              </div>
            ) : null}
          </section>
        </div>

        {/* Sticky Live Output Panel */}
        <div className="space-y-4 lg:sticky lg:top-4 lg:col-span-5 lg:self-start">
          {predictionError ? (
            <ErrorBanner
              title="Live simulation request failed"
              error={predictionError}
              onRetry={() => {
                void simulatedQuery.refetch()
                if (initialPlayerPrediction === null) {
                  void baselineQuery.refetch()
                }
              }}
            />
          ) : null}

          {!activePrediction ? (
            <div className="rounded border border-neutral-300 bg-white p-6 text-sm text-neutral-600">
              Computing baseline fair value and SHAP drivers…
            </div>
          ) : (
            <div className="space-y-4">
              <div className="rounded border border-neutral-300 bg-white p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs uppercase text-neutral-500">
                        Simulated Fair Value ({activePrediction.best_model_name})
                      </span>
                      {isUpdating ? (
                        <span className="rounded-full border border-neutral-300 bg-neutral-100 px-2 py-0.5 text-[10px] font-medium text-neutral-600">
                          Updating…
                        </span>
                      ) : null}
                    </div>
                    <div className="mt-1 text-2xl font-bold tabular-nums text-neutral-900">
                      {formatEurCompact(activePrediction.predicted_value_eur)}
                    </div>
                    <div className="mt-0.5 text-xs tabular-nums text-neutral-500">
                      log1p: {activePrediction.predicted_log_value.toFixed(4)}
                    </div>
                  </div>

                  {activePrediction.valuation ? (
                    <ValuationBadge status={activePrediction.valuation.status} />
                  ) : null}
                </div>

                {/* Baseline -> Simulated Delta Banner */}
                {showDeltaBanner && baselineEur !== null && simulatedEur !== null ? (
                  <div className="mt-3 rounded border border-neutral-200 bg-neutral-50 px-3 py-2">
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-neutral-500">
                      Baseline → Simulated Delta
                    </div>
                    <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-1.5 tabular-nums text-neutral-700">
                        <span>{formatEurCompact(baselineEur)}</span>
                        <span aria-hidden="true" className="text-neutral-400">
                          →
                        </span>
                        <span className="font-semibold text-neutral-900">
                          {formatEurCompact(simulatedEur)}
                        </span>
                      </div>
                      <span
                        className={`font-semibold tabular-nums ${
                          Math.abs(deltaEur) < 1
                            ? 'text-neutral-600'
                            : deltaEur > 0
                              ? 'text-emerald-700'
                              : 'text-rose-700'
                        }`}
                      >
                        {Math.abs(deltaEur) < 1
                          ? 'No change (€0)'
                          : `${formatSignedEurCompact(deltaEur)} (${formatSignedPct(deltaPct)})`}
                      </span>
                    </div>
                  </div>
                ) : null}

                {activePrediction.valuation ? (
                  <div className="mt-3 grid grid-cols-2 gap-2 border-t border-neutral-200 pt-3 text-xs">
                    <div>
                      <span className="text-neutral-500">Actual Input: </span>
                      <span className="font-medium tabular-nums text-neutral-900">
                        {formatEurCompact(
                          activePrediction.valuation.actual_market_value_eur,
                        )}
                      </span>
                    </div>
                    <div>
                      <span className="text-neutral-500">Valuation Gap: </span>
                      <span
                        className={`font-semibold tabular-nums ${
                          activePrediction.valuation.diff_eur >= 0
                            ? 'text-emerald-700'
                            : 'text-rose-700'
                        }`}
                      >
                        {formatSignedEurCompact(
                          activePrediction.valuation.diff_eur,
                        )}{' '}
                        ({formatSignedPct(activePrediction.valuation.diff_pct)})
                      </span>
                    </div>
                  </div>
                ) : null}
              </div>

              <div className="space-y-2">
                <h2 className="text-xs font-semibold uppercase tracking-wide text-neutral-700">
                  3-Model Comparison
                </h2>
                <ModelComparisonTable
                  comparisons={activePrediction.model_comparisons}
                  bestModelName={activePrediction.best_model_name}
                  actualMarketValueEur={
                    activePrediction.valuation?.actual_market_value_eur ?? null
                  }
                />
              </div>

              <UncertaintySummary
                interval={activePrediction.prediction_interval}
                outside={
                  activePrediction.valuation?.outside_prediction_interval
                }
              />

              <ShapChart shap={activePrediction.shap} maxItems={10} />
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

function SimulatorPage() {
  const { playerId } = Route.useSearch()
  const navigate = Route.useNavigate()

  const metadataQuery = useQuery(metadataQueryOptions())
  const playerQuery = useQuery({
    ...playerPredictQueryOptions(playerId ?? 0, 10, true),
    enabled: playerId !== undefined,
  })

  const metadata = metadataQuery.data
  const prefilledPlayer =
    playerId !== undefined && playerQuery.isSuccess
      ? playerQuery.data.player
      : null
  const initialPlayerPrediction =
    playerId !== undefined && playerQuery.isSuccess
      ? playerQuery.data.prediction
      : null

  const initialFeatures = useMemo(() => {
    if (!metadata) {
      return null
    }
    return prefilledPlayer
      ? extractPlayerFeatures(prefilledPlayer)
      : buildDefaultFeatures(metadata)
  }, [metadata, prefilledPlayer])

  if (
    metadataQuery.isPending ||
    (playerId !== undefined && playerQuery.isPending)
  ) {
    return (
      <div className="rounded border border-neutral-300 bg-white p-6 text-sm text-neutral-600">
        Loading simulator metadata{playerId ? ` and player #${playerId}` : ''}…
      </div>
    )
  }

  if (metadataQuery.isError || !metadata || !initialFeatures) {
    return (
      <ErrorBanner
        title="Failed to load simulator metadata"
        error={metadataQuery.error}
        onRetry={() => void metadataQuery.refetch()}
      />
    )
  }

  const formKey = prefilledPlayer
    ? `player-${prefilledPlayer.player_id}`
    : 'dataset-medians'

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold text-neutral-900">
          What-If Fair Value Simulator
        </h1>
        <p className="text-xs text-neutral-600">
          Load any player or start from dataset medians, apply quick scenarios,
          and tune key levers with real-time 3-model &amp; SHAP feedback.
        </p>
      </div>

      {playerId !== undefined && playerQuery.isError ? (
        <ErrorBanner
          title={`Could not load player #${playerId}; using dataset medians instead`}
          error={playerQuery.error}
        />
      ) : null}

      <SimulatorWorkspace
        key={formKey}
        metadata={metadata}
        initialFeatures={initialFeatures}
        initialActualValueEur={
          prefilledPlayer ? prefilledPlayer.market_value_in_eur : null
        }
        prefilledPlayer={prefilledPlayer}
        initialPlayerPrediction={initialPlayerPrediction}
        onSelectPlayer={(nextId) => {
          void navigate({
            search: { playerId: nextId },
            replace: true,
          })
        }}
        onClearPrefill={() => {
          void navigate({
            search: {},
            replace: true,
          })
        }}
      />
    </div>
  )
}

export const Route = createFileRoute('/simulator')({
  validateSearch: (raw: Record<string, unknown>): SimulatorSearch => ({
    playerId: parseNumber(raw.playerId, { integer: true, min: 1 }),
  }),
  component: SimulatorPage,
})
