from backend.services.search import normalize_search, match_score


def test_normalize_accents_and_special_latin_letters():
    assert normalize_search('  MÜLLER   Modrić Ødegaard Łukasz Đorđe ') == 'muller modric odegaard lukasz dorde'


def test_exact_and_partial_rank_before_typos():
    assert match_score('haaland', 'erling haaland') > match_score('haland', 'erling haaland') > 0
    assert match_score('xyzzzz', 'erling haaland') == 0
    assert match_score('de bruyne', 'kevin de bruyne') > 0
    assert match_score('a', 'erling haaland') > 0
