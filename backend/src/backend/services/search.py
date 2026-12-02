"""Accent-insensitive matching with a conservative word-level typo fallback."""
import re
import unicodedata
from difflib import SequenceMatcher


def normalize_search(value: str) -> str:
    value = value.casefold().translate(str.maketrans({'ø': 'o', 'ł': 'l', 'đ': 'd', 'ð': 'd', 'þ': 'th', 'æ': 'ae', 'œ': 'oe'}))
    value = ''.join(c for c in unicodedata.normalize('NFKD', value) if not unicodedata.combining(c))
    return ' '.join(re.sub(r'[^\w\s]', ' ', value).split())


def match_score(query: str, text: str) -> float:
    if not query or not text:
        return 0
    if query == text:
        return 4
    if text.startswith(query):
        return 3
    if query in text:
        return 2
    if len(query) < 4:
        return 0
    words = text.split()
    scores = [max((SequenceMatcher(None, token, word).ratio() for word in words), default=0) for token in query.split()]
    return sum(scores) / len(scores) if scores and min(scores) >= .78 else 0
