"""Règle des doublons de calendrier, partagée par l'outil Outlook."""
from __future__ import annotations


def doublons(evs: list[dict]) -> list[list[dict]]:
    """Groupes de doublons, celui à garder en tête (lieu le plus court). Même créneau (début et fin) et titre : le plus court
    doit correspondre au début du plus long (« Réseaux avancés » ≈ « Réseaux avancés (téléphonie, GSM, VoIP) »).
    Les séries récurrentes sont ignorées."""
    titre = lambda e: " ".join((e.get("subject") or "").split()).lower()  # noqa: E731
    creneaux: dict[str, list[dict]] = {}
    for e in evs:
        if e.get("type") in (None, "singleInstance"):
            creneaux.setdefault(f"{e['start']['dateTime'][:16]}|{e['end']['dateTime'][:16]}", []).append(e)
    groupes = []
    for liste in creneaux.values():
        paquets: list[tuple[str, list[dict]]] = []  # (titre le plus court, rendez-vous)
        for e in sorted(liste, key=lambda e: len(titre(e))):
            p = next((p for p in paquets if titre(e).startswith(p[0])), None)
            p[1].append(e) if p else paquets.append((titre(e), [e]))
        groupes += [g for _, g in paquets if len(g) > 1]
    # on garde le lieu le plus court (on supprime les lieux plus longs) ; à égalité : catégorie, puis le plus ancien
    lieu = lambda e: len(((e.get("location") or {}).get("displayName") or "").strip())  # noqa: E731
    return [sorted(g, key=lambda e: (lieu(e), not e.get("categories"), e.get("createdDateTime", ""))) for g in groupes]
