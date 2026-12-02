const LEAGUE_NAMES: Record<string, string> = {
  GB1: 'Premier League (Inggris)', ES1: 'LaLiga (Spanyol)',
  IT1: 'Serie A (Italia)', L1: 'Bundesliga (Jerman)', FR1: 'Ligue 1 (Prancis)',
  NL1: 'Eredivisie (Belanda)', PO1: 'Primeira Liga (Portugal)',
  BE1: 'Belgian Pro League (Belgia)', TR1: 'Süper Lig (Turki)',
  RU1: 'Russian Premier League (Rusia)', SC1: 'Scottish Premiership (Skotlandia)',
  GR1: 'Super League Greece (Yunani)', DK1: 'Danish Superliga (Denmark)',
  UKR1: 'Ukrainian Premier League (Ukraina)', Other: 'Liga lainnya',
}

export function formatLeague(code: string): string {
  return LEAGUE_NAMES[code] ?? code
}

export function formatPredictionSource(source: string): string {
  if (source.startsWith('train_oof_')) return 'Out-of-fold · pemain dikecualikan dari training model ini'
  if (source === 'holdout_test') return 'Holdout test · pemain dikecualikan dari training'
  if (source === 'manual_train_model') return 'Simulasi menggunakan model utama'
  return 'Model lama · dapat mencakup data training'
}
