"""Règle des doublons de calendrier, partagée par l'outil Outlook."""
from __future__ import annotations


def doublons(evs: list[dict]) -> list[list[dict]]:
    """Groupes de doublons, le plus complet en tête. Même créneau (début et fin) et titre : le plus court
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
    return [sorted(g, key=lambda e: (not e.get("categories"), not (e.get("location") or {}).get("displayName"), e.get("createdDateTime", "")))
            for g in groupes]
