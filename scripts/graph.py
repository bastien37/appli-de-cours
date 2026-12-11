"""Calendrier Microsoft 365 (celui du nouvel Outlook) via Microsoft Graph.

Connexion dans le navigateur (code d'autorisation + PKCE, retour sur http://localhost) : la personne se connecte
elle-même sur la page Microsoft ; le Carnet ne voit jamais son mot de passe, seulement un jeton de rafraîchissement gardé dans le trousseau.
"""
from __future__ import annotations

import base64
import hashlib
import json
import secrets
import urllib.error
import urllib.parse
import urllib.request

# shortcut: application publique « Microsoft Graph Command Line Tools » ; si l'école la bloque, il faudra
# enregistrer une application à soi dans Entra ID et mettre son identifiant ici.
CLIENT_ID = "14d82eec-204b-4c2f-b7e8-296a70dab67e"
AUTORITE = "https://login.microsoftonline.com/organizations/oauth2/v2.0"
SCOPES = "Calendars.ReadWrite offline_access"
API = "https://graph.microsoft.com/v1.0"


class GraphErreur(Exception):
    pass


def _post(url: str, champs: dict) -> dict:
    req = urllib.request.Request(url, data=urllib.parse.urlencode(champs).encode())
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        return json.load(e)


def lien_connexion(redirect_uri: str) -> tuple[str, str, str]:
    """Connexion dans le navigateur (code d'autorisation + PKCE). Renvoie (lien, état, vérificateur)."""
    verif = base64.urlsafe_b64encode(secrets.token_bytes(32)).rstrip(b"=").decode()
    defi = base64.urlsafe_b64encode(hashlib.sha256(verif.encode()).digest()).rstrip(b"=").decode()
    etat = secrets.token_urlsafe(16)
    q = urllib.parse.urlencode({"client_id": CLIENT_ID, "response_type": "code", "redirect_uri": redirect_uri,
                                "response_mode": "query", "scope": SCOPES, "state": etat, "prompt": "select_account",
                                "code_challenge": defi, "code_challenge_method": "S256"})
    return f"{AUTORITE}/authorize?{q}", etat, verif


def echanger_code(code: str, redirect_uri: str, verif: str) -> dict:
    d = _post(f"{AUTORITE}/token", {"grant_type": "authorization_code", "client_id": CLIENT_ID, "code": code,
                                    "redirect_uri": redirect_uri, "code_verifier": verif, "scope": SCOPES})
    if "refresh_token" not in d:
        raise GraphErreur(_explication(d))
    return d


def rafraichir(refresh_token: str) -> dict:
    d = _post(f"{AUTORITE}/token", {"grant_type": "refresh_token", "client_id": CLIENT_ID,
                                    "refresh_token": refresh_token, "scope": SCOPES})
    if "access_token" not in d:
        raise GraphErreur(_explication(d))
    return d


def _explication(d: dict) -> str:
    txt = d.get("error_description", d.get("error", "erreur inconnue")).split("\r\n")[0]
    if any(k in txt for k in ("AADSTS53003", "AADSTS53000", "AADSTS50105")):
        return "L'école bloque cette connexion (règle d'accès de l'administrateur). Utilise l'Outlook classique pour les doublons."
    if "AADSTS65001" in txt or "consent" in txt.lower() or "AADSTS90094" in txt:
        return "L'école n'autorise pas cette connexion sans l'accord d'un administrateur."
    if d.get("error") == "invalid_grant":
        return "Connexion Microsoft expirée : reconnecte-toi."
    return "Microsoft : " + txt[:160]


def appel(jeton: str, methode: str, chemin: str) -> dict:
    url = chemin if chemin.startswith("http") else API + chemin
    req = urllib.request.Request(url, method=methode, headers={"Authorization": f"Bearer {jeton}",
                                                               "Prefer": 'outlook.timezone="Europe/Paris"'})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            corps = r.read()
            return json.loads(corps) if corps else {}
    except urllib.error.HTTPError as e:
        raise GraphErreur(f"Microsoft Graph répond {e.code} ({methode} {chemin.split('?')[0]})")


def evenements(jeton: str, debut: str, fin: str) -> list[dict]:
    q = urllib.parse.urlencode({"startDateTime": debut, "endDateTime": fin, "$top": "500",
                                "$select": "id,subject,start,end,location,categories,createdDateTime,type"})
    url, sortie = f"/me/calendar/calendarView?{q}", []
    while url:
        d = appel(jeton, "GET", url)
        sortie += d.get("value", [])
        url = d.get("@odata.nextLink")
    return sortie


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


def supprimer(jeton: str, ident: str):
    appel(jeton, "DELETE", f"/me/events/{urllib.parse.quote(ident)}")  # va dans « Éléments supprimés »
