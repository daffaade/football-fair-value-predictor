import { useEffect, useId, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { playerSuggestionsQueryOptions } from '@/lib/queries'
import { formatLeague } from '@/lib/leagues'
import type { PlayerSuggestion } from '@/lib/types'

interface PlayerSearchProps {
  value: string
  onSearch: (query: string) => void
  onSelect: (player: PlayerSuggestion) => void
}

export function PlayerSearch({ value, onSearch, onSelect }: PlayerSearchProps) {
  const [draft, setDraft] = useState(value)
  const [debounced, setDebounced] = useState(value)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const listId = useId()
  const inputId = useId()
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(draft.trim()), 300)
    return () => clearTimeout(timer)
  }, [draft])
  const query = useQuery(playerSuggestionsQueryOptions(debounced))
  // Never let a previous query's response be selectable while the draft has changed.
  const current = draft.trim() === debounced
  const items = current ? query.data?.items ?? [] : []
  const visible = open && draft.trim().length >= 2
  const selected = visible && active >= 0 ? items[active] : undefined

  return (
    <search className="relative sm:col-span-2">
      <form action="/" method="get" onSubmit={(event) => {
        event.preventDefault()
        setOpen(false)
        if (selected) onSelect(selected)
        else onSearch(draft.trim())
      }}>
        <label htmlFor={inputId} className="block text-[11px] font-medium uppercase text-neutral-600">
          Player / Club Search
        </label>
        <p id={`${inputId}-hint`} className="mb-1 text-xs text-neutral-600">Ketik nama tanpa aksen; salah ketik ringan juga didukung.</p>
        <div className="flex gap-1.5">
          <input id={inputId} name="search" type="text" role="combobox"
            aria-autocomplete="list" aria-expanded={visible} aria-controls={listId}
            aria-describedby={`${inputId}-hint`}
            aria-activedescendant={selected ? `${listId}-${selected.player_id}` : undefined}
            autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false}
            maxLength={100} value={draft} placeholder="Nama pemain atau klub…"
            onChange={(event) => { setDraft(event.target.value); setActive(-1); setOpen(true) }}
            onFocus={() => setOpen(true)} onBlur={() => { setOpen(false); setActive(-1) }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) {
                if (event.key === 'Enter') event.preventDefault()
                return
              }
              if (event.key === 'Escape') { setOpen(false); setActive(-1); event.preventDefault() }
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault(); setOpen(true)
                if (items.length) setActive((index) => event.key === 'ArrowDown'
                  ? (index + 1) % items.length : (index <= 0 ? items.length - 1 : index - 1))
              }
              if (event.key === 'Enter' && selected) {
                event.preventDefault(); setOpen(false); onSelect(selected)
              }
            }}
            className="min-w-0 w-full rounded border border-neutral-500 bg-white px-2.5 py-2 text-base text-neutral-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-900" />
          <button type="submit" className="rounded border border-neutral-800 bg-neutral-900 px-3 py-2 text-sm font-medium text-white hover:bg-neutral-800">Cari</button>
          {draft || value ? <button type="button" onClick={() => {
            setDraft(''); setOpen(false); setActive(-1); onSearch('')
          }} className="rounded border border-neutral-500 bg-white px-2.5 py-2 text-sm text-neutral-700 hover:bg-neutral-100">Clear</button> : null}
        </div>
        {visible ? (
          <div className="absolute inset-x-0 top-full z-20 mt-1 max-h-80 overflow-y-auto rounded border border-neutral-400 bg-white">
            <ul id={listId} role="listbox" aria-label="Saran pemain">
              {items.map((player, index) => (
                <li key={player.player_id} id={`${listId}-${player.player_id}`} role="option"
                  aria-selected={active === index}
                  onPointerDown={(event) => { event.preventDefault(); setOpen(false); onSelect(player) }}
                  className={`cursor-pointer px-3 py-2 text-sm hover:bg-neutral-100 ${active === index ? 'bg-neutral-200' : ''}`}>
                  <span className="block font-semibold text-neutral-900">{player.name}</span>
                  <span className="block text-xs text-neutral-600">{player.current_club_name} · {player.position} · {formatLeague(player.league_group)}</span>
                </li>
              ))}
            </ul>
            {!current || query.isFetching ? <p className="px-3 py-3 text-sm text-neutral-600">Mencari pemain…</p>
              : query.isError ? <p className="px-3 py-3 text-sm text-rose-800">Saran gagal dimuat. Tekan Cari untuk mencoba pencarian.</p>
                : items.length === 0 ? <p className="px-3 py-3 text-sm text-neutral-600">Tidak ada pemain yang cocok.</p> : null}
          </div>
        ) : <ul id={listId} role="listbox" aria-label="Saran pemain" hidden />}
        <p role="status" className="sr-only">{visible && current && !query.isFetching ? `${items.length} saran pemain` : ''}</p>
      </form>
    </search>
  )
}
