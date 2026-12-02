import numpy as np
import pandas as pd
import pytest

from backend.preprocessing import NumericCleaner
from backend.training import build_player_level_dataset


def test_export_failure_restores_previous_artifact_set(tmp_path, monkeypatch):
    import os
    from backend.training import publish_artifacts
    stage = tmp_path / 'stage'
    stage.mkdir()
    live = tmp_path / 'live'
    live.mkdir()
    pairs = []
    for name in ['model.joblib', 'dataset.csv', 'metadata.joblib']:
        (stage / name).write_text('new')
        (live / name).write_text('old')
        pairs.append((stage / name, live / name))
    original_replace = os.replace
    calls = 0
    def fail_second(source, target):
        nonlocal calls
        calls += 1
        if calls == 2:
            raise OSError('simulated disk failure')
        original_replace(source, target)
    monkeypatch.setattr(os, 'replace', fail_second)
    with pytest.raises(OSError, match='simulated disk failure'):
        publish_artifacts(pairs)
    assert all(target.read_text() == 'old' for _, target in pairs)


def test_numeric_cleaner_learns_only_training_statistics():
    train = pd.DataFrame({'height_in_cm': [170., 180., np.nan], 'goals_per_90': [0., 1., 2.]})
    cleaner = NumericCleaner().fit(train)
    result = cleaner.transform(pd.DataFrame({'height_in_cm': [np.nan, 220.], 'goals_per_90': [100., 0.]}))
    assert result[0, 0] == 175
    assert result[1, 0] == 220
    assert result[0, 1] == 1.98
    assert cleaner.medians_[0] == 175


def test_all_null_numeric_column_is_finite():
    result = NumericCleaner().fit_transform(pd.DataFrame({'height_in_cm': [np.nan, np.nan]}))
    assert np.isfinite(result).all()


def test_career_and_recent_stats_stop_at_valuation_and_target_matches_date():
    tables = {
        'players': pd.DataFrame([{'player_id': 1, 'current_club_id': 1, 'market_value_in_eur': 999}]),
        'appearances': pd.DataFrame([
            {'player_id': 1, 'appearance_id': str(i), 'competition_id': 'CL', 'date': date,
             'minutes_played': 90, 'goals': goals, 'assists': 0, 'yellow_cards': 0, 'red_cards': 0}
            for i, date, goals in [(1, '2025-12-01', 1), (2, '2026-07-01', 5)]
        ]),
        'clubs': pd.DataFrame([{'club_id': 1, 'national_team_players': 3, 'stadium_seats': 30000, 'foreigners_percentage': 50}]),
        'competitions': pd.DataFrame(),
        'valuations': pd.DataFrame([{'player_id': 1, 'date': '2026-01-01', 'market_value_in_eur': 1000000,
            'current_club_id': 1, 'current_club_name': 'Club at valuation', 'player_club_domestic_competition_id': 'GB1'}]),
    }
    result = build_player_level_dataset(tables).iloc[0]
    assert result['total_minutes'] == 90
    assert result['total_goals'] == 1
    assert result['recent_minutes'] == 90
    assert result['market_value_in_eur'] == 1000000


def test_club_and_league_use_dated_valuation_record():
    tables = {
        'players': pd.DataFrame([{'player_id': 1, 'current_club_id': 9, 'current_club_name': 'New club',
            'current_club_domestic_competition_id': 'IT1', 'market_value_in_eur': 999}]),
        'appearances': pd.DataFrame([{'player_id': 1, 'appearance_id': 'a', 'competition_id': 'CL',
            'date': '2025-12-01', 'minutes_played': 90, 'goals': 0, 'assists': 0, 'yellow_cards': 0, 'red_cards': 0}]),
        'clubs': pd.DataFrame([
            {'club_id': 9, 'national_team_players': 30, 'stadium_seats': 90000, 'foreigners_percentage': 90},
            {'club_id': 2, 'national_team_players': 3, 'stadium_seats': 30000, 'foreigners_percentage': 50}]),
        'valuations': pd.DataFrame([{'player_id': 1, 'date': '2026-01-01', 'market_value_in_eur': 1000000,
            'current_club_id': 2, 'current_club_name': 'Club at valuation', 'player_club_domestic_competition_id': 'ES1'}]),
    }
    result = build_player_level_dataset(tables).iloc[0]
    assert result.current_club_id == 2
    assert result.current_club_name == 'Club at valuation'
    assert result.current_club_domestic_competition_id == 'ES1'
    assert result.club_national_team_players == 3
