import { formatEurCompact } from '@/lib/format'
import type { PredictionInterval } from '@/lib/types'

export function UncertaintySummary({ interval, outside }: {
  interval: PredictionInterval | null
  outside?: boolean | null
}) {
  if (!interval) return <p className="text-sm text-neutral-600">Rentang ketidakpastian belum dikalibrasi. Label valuasi hanya sinyal awal.</p>
  return (
    <section className="space-y-2 rounded border border-neutral-300 bg-white p-4 text-sm text-neutral-800">
      <h2 className="font-semibold">Rentang empiris {Math.round(interval.coverage * 100)}%</h2>
      <p className="text-lg font-semibold tabular-nums">{formatEurCompact(interval.lower_eur)} – {formatEurCompact(interval.upper_eur)}</p>
      {outside === false ? <p>Harga aktual berada di dalam rentang. Selisih prediksi belum memberikan sinyal valuasi yang kuat.</p>
        : outside === true ? <p>Harga aktual berada di luar rentang. Sinyal ini tetap perlu diperiksa melalui scouting.</p> : null}
      <p className="text-xs leading-relaxed text-neutral-600">Dikalibrasi dari galat prediksi {interval.n_calibration.toLocaleString()} pemain train yang dinilai di luar fold pelatihannya. Ini rentang empiris populasi, bukan jaminan {Math.round(interval.coverage * 100)}% untuk setiap pemain. Margin valuasi ±10% atau pilihan Anda adalah aturan terpisah.</p>
    </section>
  )
}
