"""Client minimal pour Moodle (API web service de l'appli mobile) + export iCal du calendrier.

La connexion Moodle de l'EAE passe par Microsoft (OpenID Connect) : pas de mot de passe ici, mais un
jeton « Moodle mobile web service », obtenu par le lien de lancement mobile (voir serveur.py).
Bibliothèque standard uniquement.
"""
from __future__ import annotations

import base64
import datetime as dt
import hashlib
import json
import re
import secrets
import urllib.parse
import urllib.request

UA = "Mozilla/5.0 (carnet-cours; usage personnel)"
SERVICE = "moodle_mobile_app"
SCHEMA = "moodlemobile"


class MoodleErreur(Exception):
    pass


class JetonExpire(MoodleErreur):
    pass


def _ouvrir(url: str, donnees: dict | None = None, timeout: int = 30):
    corps = urllib.parse.urlencode(donnees, doseq=True).encode() if donnees is not None else None
    req = urllib.request.Request(url, data=corps, headers={"User-Agent": UA})
    return urllib.request.urlopen(req, timeout=timeout)


def racine_actuelle(adresse: str = "https://moodle.ecole-air.fr") -> str:
    """moodle.ecole-air.fr redirige vers le Moodle de l'année (ex. moodle26-27.ecole-air.fr)."""
    with _ouvrir(adresse.rstrip("/") + "/login/index.php") as r:
        u = urllib.parse.urlparse(r.geturl())
    return f"{u.scheme}://{u.netloc}"


# ---------- obtention du jeton par le lancement mobile ----------
def nouveau_passeport() -> str:
    return secrets.token_hex(8)


def lien_lancement(racine: str, passeport: str) -> str:
    q = urllib.parse.urlencode({"service": SERVICE, "passport": passeport, "urlscheme": SCHEMA})
    return f"{racine.rstrip('/')}/admin/tool/mobile/launch.php?{q}"


def lire_retour_lancement(url: str, racine: str, passeport: str) -> str:
    """Décode « moodlemobile://token=BASE64 » (signature:::jeton[:::jeton privé]) et vérifie la signature."""
    m = re.search(r"token=([A-Za-z0-9+/=_-]+)", url)
    if not m:
        raise MoodleErreur("Lien de retour Moodle illisible.")
    brut = m.group(1)
    brut += "=" * (-len(brut) % 4)
    try:
        parties = base64.b64decode(brut.replace("-", "+").replace("_", "/")).decode().split(":::")
    except Exception as e:
        raise MoodleErreur("Jeton Moodle illisible.") from e
    if len(parties) < 2:
        raise MoodleErreur("Jeton Moodle incomplet.")
    attendu = {hashlib.md5((racine.rstrip("/") + passeport).encode()).hexdigest(),
               hashlib.md5((racine.rstrip("/") + "/" + passeport).encode()).hexdigest()}
    if parties[0] not in attendu:
        raise MoodleErreur("Signature du jeton invalide : relance la connexion depuis l'appli.")
    return parties[1]


# ---------- API ----------
class Moodle:
    def __init__(self, racine: str, jeton: str, timeout: int = 30):
        self.racine = racine.rstrip("/")
        self.jeton = jeton
        self.timeout = timeout

    def appel(self, fonction: str, **params):
        donnees = {"wstoken": self.jeton, "wsfunction": fonction, "moodlewsrestformat": "json"}
        for k, v in params.items():
            _aplatir(donnees, k, v)
        with _ouvrir(self.racine + "/webservice/rest/server.php", donnees, self.timeout) as r:
            rep = json.loads(r.read().decode("utf-8", "replace") or "null")
        if isinstance(rep, dict) and rep.get("exception"):
            if rep.get("errorcode") in ("invalidtoken", "accessexception"):
                raise JetonExpire("Jeton Moodle expiré : reconnecte Moodle dans Réglages.")
            raise MoodleErreur(f"Moodle : {rep.get('message') or rep.get('errorcode')}")
        return rep

    def profil(self) -> dict:
        return self.appel("core_webservice_get_site_info")

    def cours(self, userid: int) -> list[dict]:
        return self.appel("core_enrol_get_users_courses", userid=userid) or []

    def contenus(self, courseid: int) -> list[dict]:
        return self.appel("core_course_get_contents", courseid=courseid) or []

    def echeances(self, depuis: int) -> list[dict]:
        rep = self.appel("core_calendar_get_action_events_by_timesort", timesortfrom=depuis, limitnum=50)
        return (rep or {}).get("events", [])

    def url_fichier(self, fileurl: str) -> str:
        sep = "&" if "?" in fileurl else "?"
        return f"{fileurl}{sep}token={urllib.parse.quote(self.jeton)}"

    def telecharger(self, fileurl: str) -> bytes:
        with _ouvrir(self.url_fichier(fileurl), timeout=120) as r:
            return r.read()


def _aplatir(sortie: dict, cle: str, val):
    if isinstance(val, (list, tuple)):
        for i, v in enumerate(val):
            _aplatir(sortie, f"{cle}[{i}]", v)
    elif isinstance(val, dict):
        for k, v in val.items():
            _aplatir(sortie, f"{cle}[{k}]", v)
    else:
        sortie[cle] = val


def resume_cours(m: Moodle, c: dict) -> dict:
    """Cours → sections et fichiers (ressources, dossiers, devoirs avec pièces jointes)."""
    fichiers, sections = [], []
    for s in m.contenus(c["id"]):
        sections.append(s.get("name", ""))
        for mod in s.get("modules", []):
            if not mod.get("uservisible", True):
                continue
            for f in mod.get("contents", []) or []:
                if f.get("type") != "file":
                    continue
                fichiers.append({
                    "nom": f.get("filename"), "titre": mod.get("name"), "section": s.get("name", ""),
                    "fileurl": f.get("fileurl"), "taille": f.get("filesize", 0),
                    "modifie": dt.datetime.fromtimestamp(f.get("timemodified") or 0).isoformat(timespec="minutes"),
                    "type": f.get("mimetype", ""), "page": mod.get("url", ""),
                })
    return {"id": c["id"], "nom": c.get("fullname", ""), "court": c.get("shortname", ""),
            "url": f"{m.racine}/course/view.php?id={c['id']}", "sections": sections, "fichiers": fichiers}


def resume_echeance(e: dict) -> dict:
    c = e.get("course") or {}
    return {"id": f"moodle-{e.get('id')}", "titre": e.get("name", "").replace(" est à remettre", "").strip(),
            "date": dt.datetime.fromtimestamp(e.get("timesort") or e.get("timestart") or 0).isoformat(timespec="minutes"),
            "cours": c.get("fullname", ""), "cours_id": c.get("id"), "type": e.get("modulename", ""),
            "url": (e.get("action") or {}).get("url") or e.get("url", "")}


# ---------- export iCal (durable, sans jeton) ----------
def lire_ical(url: str) -> list[dict]:
    if not url.startswith("https://"):
        raise MoodleErreur("L'adresse d'export du calendrier doit commencer par https://")
    with _ouvrir(url) as r:
        texte = r.read().decode("utf-8", "replace")
    return analyser_ical(texte)


def analyser_ical(texte: str) -> list[dict]:
    lignes = re.sub(r"\r?\n[ \t]", "", texte).splitlines()
    sortie, ev = [], None
    for l in lignes:
        if l == "BEGIN:VEVENT":
            ev = {}
        elif l == "END:VEVENT" and ev is not None:
            if ev.get("date"):
                sortie.append(ev)
            ev = None
        elif ev is not None and ":" in l:
            cle, val = l.split(":", 1)
            nom = cle.split(";")[0]
            val = val.replace("\\n", "\n").replace("\\,", ",").replace("\\;", ";")
            if nom == "SUMMARY":
                ev["titre"] = val.replace(" est à remettre", "").strip()
            elif nom == "UID":
                ev["id"] = "ical-" + val
            elif nom == "CATEGORIES":
                ev["cours"] = val
            elif nom == "DTSTART":
                ev["date"] = _date_ical(val)
    return sortie


def _date_ical(v: str) -> str:
    m = re.match(r"(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)?(Z)?)?", v)
    if not m:
        return ""
    a, mo, j, h, mi, s, z = m.groups()
    d = dt.datetime(int(a), int(mo), int(j), int(h or 0), int(mi or 0))
    if z:
        d = d.replace(tzinfo=dt.timezone.utc).astimezone().replace(tzinfo=None)
    return d.isoformat(timespec="minutes")
