import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Search, X } from 'lucide-react'
import { PlayerAvatar } from '@/components/PlayerAvatar'
import { formatEurCompact } from '@/lib/format'
import { formatLeague } from '@/lib/leagues'
import { playersQueryOptions } from '@/lib/queries'
import type { PlayerRecord } from '@/lib/types'

interface SimulatorPlayerPickerProps {
  prefilledPlayer: PlayerRecord | null
  onSelectPlayer: (playerId: number) => void
  onClearPrefill: () => void
}

export function SimulatorPlayerPicker({
  prefilledPlayer,
  onSelectPlayer,
  onClearPrefill,
}: SimulatorPlayerPickerProps) {
  const [searchInput, setSearchInput] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [isOpen, setIsOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(-1)
  const containerRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    const trimmed = searchInput.trim()
    const timer = window.setTimeout(() => {
      setDebouncedQuery(trimmed)
    }, 250)
    return () => window.clearTimeout(timer)
  }, [searchInput])

  useEffect(() => {
    if (!isOpen) {
      return
    }
    const handlePointerDown = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setIsOpen(false)
      }
    }
    document.addEventListener('mousedown', handlePointerDown)
    return () => document.removeEventListener('mousedown', handlePointerDown)
  }, [isOpen])

  const playersQuery = useQuery({
    ...playersQueryOptions({
      search: debouncedQuery.length > 0 ? debouncedQuery : undefined,
      limit: 8,
      sort_by: 'market_value_in_eur',
      order: 'desc',
    }),
    enabled: isOpen || debouncedQuery.length > 0,
  })

  const results = playersQuery.data?.items ?? []
  const clampedActiveIndex =
    activeIndex >= 0 && activeIndex < results.length ? activeIndex : -1
  const activeOptionId =
    isOpen && clampedActiveIndex >= 0
      ? `sim-player-option-${results[clampedActiveIndex].player_id}`
      : undefined

  const handleSelect = (playerId: number) => {
    setIsOpen(false)
    setActiveIndex(-1)
    setSearchInput('')
    setDebouncedQuery('')
    onSelectPlayer(playerId)
  }

  return (
    <div className="grid grid-cols-1 gap-3 lg:grid-cols-12 lg:items-center">
      {/* Searchable Player Loader */}
      <div
        ref={containerRef}
        className="relative lg:col-span-6"
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            setIsOpen(false)
            setActiveIndex(-1)
            inputRef.current?.blur()
          } else if (e.key === 'ArrowDown') {
            e.preventDefault()
            setIsOpen(true)
            if (results.length > 0) {
              setActiveIndex((prev) =>
                prev < 0 || prev >= results.length - 1 ? 0 : prev + 1,
              )
            }
          } else if (e.key === 'ArrowUp') {
            e.preventDefault()
            setIsOpen(true)
            if (results.length > 0) {
              setActiveIndex((prev) =>
                prev <= 0 ? results.length - 1 : prev - 1,
              )
            }
          } else if (e.key === 'Enter' && isOpen && clampedActiveIndex >= 0) {
            e.preventDefault()
            handleSelect(results[clampedActiveIndex].player_id)
          }
        }}
      >
        <label
          htmlFor="sim-player-picker"
          className="block text-[11px] font-semibold uppercase tracking-wide text-neutral-600"
        >
          Load Player Baseline
        </label>
        <div className="relative mt-1">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400"
          />
          <input
            ref={inputRef}
            id="sim-player-picker"
            type="text"
            role="combobox"
            aria-expanded={isOpen}
            aria-controls="sim-player-picker-listbox"
            aria-activedescendant={activeOptionId}
            aria-autocomplete="list"
            value={searchInput}
            placeholder="Search player or club (e.g. Bellingham, Pedri)…"
            onFocus={() => setIsOpen(true)}
            onChange={(e) => {
              setSearchInput(e.target.value)
              setActiveIndex(-1)
              setIsOpen(true)
            }}
            className="w-full rounded border border-neutral-300 bg-white py-1.5 pl-8 pr-8 text-sm text-neutral-900 placeholder:text-neutral-400 focus:border-neutral-500 focus:outline-none"
          />
          {searchInput.length > 0 ? (
            <button
              type="button"
              aria-label="Clear player search"
              onClick={() => {
                setSearchInput('')
                setDebouncedQuery('')
                setActiveIndex(-1)
                inputRef.current?.focus()
              }}
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </div>

        {isOpen ? (
          <div
            id="sim-player-picker-listbox"
            role="listbox"
            className="absolute left-0 right-0 top-full z-30 mt-1 max-h-80 overflow-y-auto rounded border border-neutral-300 bg-white shadow-lg"
          >
            <div className="flex items-center justify-between border-b border-neutral-200 bg-neutral-50 px-3 py-1.5 text-[11px] font-medium text-neutral-500">
              <span>
                {debouncedQuery
                  ? `Matches for "${debouncedQuery}"`
                  : 'Top players by market value'}
              </span>
              {playersQuery.isFetching ? <span>Searching…</span> : null}
            </div>

            {playersQuery.isPending ? (
              <div className="px-3 py-4 text-center text-xs text-neutral-500">
                Loading players…
              </div>
            ) : playersQuery.isError ? (
              <div className="px-3 py-3 text-xs text-rose-700">
                Failed to load players. Please try again.
              </div>
            ) : results.length === 0 ? (
              <div className="px-3 py-4 text-center text-xs text-neutral-500">
                No players match &ldquo;{debouncedQuery}&rdquo;.
              </div>
            ) : (
              <ul className="divide-y divide-neutral-100">
                {results.map((player, idx) => {
                  const isSelected =
                    prefilledPlayer?.player_id === player.player_id
                  const isActive = idx === clampedActiveIndex
                  return (
                    <li key={player.player_id}>
                      <button
                        id={`sim-player-option-${player.player_id}`}
                        type="button"
                        role="option"
                        aria-selected={isSelected || isActive}
                        onMouseEnter={() => setActiveIndex(idx)}
                        onClick={() => handleSelect(player.player_id)}
                        className={`flex w-full items-center gap-3 px-3 py-2 text-left transition-colors hover:bg-neutral-100 ${
                          isActive
                            ? 'bg-neutral-100'
                            : isSelected
                              ? 'bg-neutral-50'
                              : ''
                        }`}
                      >
                        <PlayerAvatar
                          src={player.image_url}
                          name={player.name}
                          size="sm"
                          shape="circle"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-sm font-medium text-neutral-900">
                            {player.name}
                          </div>
                          <div className="truncate text-xs text-neutral-500">
                            {player.current_club_name} ·{' '}
                            {formatLeague(player.league_group)} ·{' '}
                            {player.position}
                          </div>
                        </div>
                        <div className="shrink-0 text-right">
                          <div className="text-xs font-semibold tabular-nums text-neutral-900">
                            {formatEurCompact(player.market_value_in_eur)}
                          </div>
                          <div className="text-[10px] text-neutral-500">
                            Actual
                          </div>
                        </div>
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        ) : null}
      </div>

      {/* Active Baseline Banner */}
      <div className="lg:col-span-6">
        {prefilledPlayer ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded border border-neutral-300 bg-neutral-50 px-3 py-2">
            <div className="flex min-w-0 items-center gap-3">
              <PlayerAvatar
                src={prefilledPlayer.image_url}
                name={prefilledPlayer.name}
                size="sm"
                shape="circle"
              />
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <Link
                    to="/players/$playerId"
                    params={{ playerId: String(prefilledPlayer.player_id) }}
                    className="truncate text-sm font-semibold text-neutral-900 underline decoration-neutral-300 underline-offset-2 hover:decoration-neutral-900"
                  >
                    {prefilledPlayer.name}
                  </Link>
                  <span className="shrink-0 rounded border border-neutral-300 bg-white px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-neutral-700">
                    {formatEurCompact(prefilledPlayer.market_value_in_eur)}
                  </span>
                </div>
                <div className="truncate text-xs text-neutral-600">
                  {prefilledPlayer.current_club_name} ·{' '}
                  {formatLeague(prefilledPlayer.league_group)} ·{' '}
                  {prefilledPlayer.position}
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={onClearPrefill}
              className="shrink-0 rounded border border-neutral-300 bg-white px-2.5 py-1 text-xs font-medium text-neutral-700 hover:bg-neutral-100"
            >
              Reset to Medians
            </button>
          </div>
        ) : (
          <div className="flex items-center justify-between rounded border border-dashed border-neutral-300 bg-neutral-50 px-3 py-2.5 text-xs text-neutral-600">
            <span>
              Baseline: <strong className="text-neutral-800">Dataset Medians</strong>{' '}
              (pick any player on the left to load real stats)
            </span>
          </div>
        )}
      </div>
    </div>
  )
}
