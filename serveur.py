#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.10"
# dependencies = ["keyring>=25"]
# ///
"""Serveur local du Carnet de cours : sert l'appli et synchronise WebAurion et Moodle à intervalle régulier.

    uv run serveur.py                  # http://localhost:8000, accessible seulement depuis cet ordinateur
    uv run serveur.py --port 8080
    uv run serveur.py --hote 0.0.0.0   # accessible depuis le réseau local (ex. Raspberry Pi) — voir README
    uv run serveur.py --ouvrir         # ouvre aussi le navigateur (utilisé par le raccourci)
    uv run serveur.py --jeton URL      # reçoit le jeton Moodle (appelé par Windows via le lien moodlemobile://)

uv installe tout seul Python et la dépendance `keyring` (déclarées ci-dessus, PEP 723).

Secrets (mot de passe WebAurion, jeton Moodle, lien de calendrier Moodle) : jamais dans le dépôt.
Ils vont dans le trousseau du système (Gestionnaire d'identifiants Windows, via `keyring`), sinon dans
~/.config/carnet-cours/secrets.json (lisible par toi seul).
"""
from __future__ import annotations

import argparse
import datetime as dt
import io
import json
import os
import re
import shutil
import sys
import threading
import traceback
import urllib.error
import urllib.parse
import urllib.request
import webbrowser
import zipfile
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

RACINE = Path(__file__).resolve().parent
DATA = RACINE / "data"
CONF = Path(os.environ.get("CARNET_CONF", Path.home() / ".config" / "carnet-cours"))
if sys.stdout is None or sys.stderr is None:  # lancé sans console (uvw) : journal dès maintenant, pour voir une erreur d'import
    CONF.mkdir(parents=True, exist_ok=True)
    sys.stdout = sys.stderr = open(CONF / "serveur.log", "a", encoding="utf-8", buffering=1)
sys.path.insert(0, str(RACINE / "scripts"))
import moodle as mdl  # noqa: E402
import notifier  # noqa: E402
import outlook  # noqa: E402
import wifi  # noqa: E402
import graph  # noqa: E402
import synchro as sy  # noqa: E402
from aurion import Aurion, AurionErreur  # noqa: E402

try:
    import keyring  # type: ignore
except Exception:  # pragma: no cover
    keyring = None

VERSION = "11"  # change à chaque évolution du serveur : un double-clic remplace l'ancien serveur encore lancé
SERVICE = "carnet-cours"
INTERVALLE_MIN = 30
WEBAURION = "https://webaurion.ecole-air.fr"
MOODLE = "https://moodle.ecole-air.fr"


# ---------- secrets & réglages ----------
class Coffre:
    fichier = CONF / "secrets.json"

    @staticmethod
    def _proteger():
        CONF.mkdir(parents=True, exist_ok=True)
        try:
            os.chmod(CONF, 0o700)
        except OSError:
            pass

    def _fichier(self) -> dict:
        try:
            return json.loads(self.fichier.read_text()) if self.fichier.exists() else {}
        except json.JSONDecodeError:
            return {}

    def lire(self, nom: str) -> str | None:
        if keyring:
            try:
                v = keyring.get_password(SERVICE, nom)
                if v:
                    return v
            except Exception:
                pass
        return self._fichier().get(nom)

    def ecrire(self, nom: str, valeur: str) -> str:
        self._proteger()
        if keyring:
            try:
                keyring.set_password(SERVICE, nom, valeur)
                d = self._fichier()
                if d.pop(nom, None) is not None:
                    self._ecrire_fichier(d)
                return "trousseau"
            except Exception:
                pass
        d = self._fichier()
        d[nom] = valeur
        self._ecrire_fichier(d)
        return "fichier"

    def _ecrire_fichier(self, d: dict):
        fd = os.open(self.fichier, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w") as f:
            json.dump(d, f)

    def effacer(self, nom: str):
        if keyring:
            try:
                keyring.delete_password(SERVICE, nom)
            except Exception:
                pass
        d = self._fichier()
        if d.pop(nom, None) is not None:
            self._ecrire_fichier(d)

    def reglages(self) -> dict:
        f = CONF / "reglages.json"
        try:
            return json.loads(f.read_text()) if f.exists() else {}
        except json.JSONDecodeError:
            return {}

    def maj_reglages(self, **kv):
        self._proteger()
        r = self.reglages()
        r.update(kv)
        (CONF / "reglages.json").write_text(json.dumps(r, ensure_ascii=False, indent=1))


COFFRE = Coffre()


def _migrer():
    """Ancien format (v1) : identifiants.json ou trousseau « carnet-cours-webaurion »."""
    r = COFFRE.reglages()
    ident = r.get("identifiant")
    if not ident or COFFRE.lire("webaurion"):
        return
    mdp = None
    if keyring:
        try:
            mdp = keyring.get_password("carnet-cours-webaurion", ident)
        except Exception:
            pass
    ancien = CONF / "identifiants.json"
    if not mdp and ancien.exists():
        mdp = json.loads(ancien.read_text()).get("mot_de_passe")
    if mdp:
        COFFRE.ecrire("webaurion", mdp)
        ancien.unlink(missing_ok=True)


# ---------- synchronisation ----------
def _module_de(prog: dict):
    """Événement → nom du module (via les codes WebAurion du programme), selon le semestre de la date."""
    codes = {}
    for a in prog.get("annees", []):
        for s in a["semestres"]:
            for ue in s["ues"]:
                for m in ue["modules"]:
                    for c in m.get("aurion", []) or (ue.get("aurion", []) if m is ue["modules"][0] else []):
                        codes.setdefault(c, []).append((s["debut"], s["fin"], m["nom"]))
    def f(e):
        cands = codes.get(e["code"], [])
        d = e["debut"][:10]
        return next((n for a, b, n in cands if a <= d <= b), cands[0][2] if cands else None)
    return f


def _titre_ev(prog: dict):
    codes = {}
    for a in prog.get("annees", []):
        for s in a["semestres"]:
            for ue in s["ues"]:
                for c in ue.get("aurion", []):
                    codes.setdefault(c, ue["nom"])
                for m in ue["modules"]:
                    for c in m.get("aurion", []):
                        codes[c] = m["nom"]
    lib = prog.get("libelles_aurion", {})
    return lambda e: codes.get(e["code"]) or lib.get(e["code"]) or e.get("description") or e["code"]


class Synchro:
    def __init__(self):
        self.verrou = threading.Lock()
        self.reveil = threading.Event()
        r = COFFRE.reglages()
        self.etat = {"webaurion": {"succes": None, "message": "Jamais synchronisé"},
                     "moodle": {"succes": None, "message": "Non connecté"}, "derniere": None, **r.get("etat", {})}
        self.etat["en_cours"] = False
        self.echecs = 0

    @property
    def intervalle(self) -> int:
        return max(INTERVALLE_MIN, int(COFFRE.reglages().get("intervalle_min", 120)))

    def lancer(self) -> dict:
        if not self.verrou.acquire(blocking=False):
            return {"ok": False, "message": "Une synchronisation est déjà en cours."}
        nouveautes = []
        try:
            self.etat["en_cours"] = True
            r = COFFRE.reglages()
            if r.get("identifiant") and COFFRE.lire("webaurion"):
                self.etat["webaurion"] = self._webaurion(r, nouveautes)
            if COFFRE.lire("moodle_jeton") or COFFRE.lire("moodle_ical"):
                self.etat["moodle"] = self._moodle(r, nouveautes)
            ok = all(self.etat[k]["succes"] is not False for k in ("webaurion", "moodle"))
            self.echecs = 0 if ok else self.echecs + 1
            if self.echecs == 3:  # prévenir une fois, pas à chaque essai
                nouveautes.append(sy.alerte("erreur", "La synchronisation échoue depuis 3 essais",
                                            self.etat["webaurion"]["message"] if self.etat["webaurion"]["succes"] is False
                                            else self.etat["moodle"]["message"], lien="#reglages"))
            sy.ajouter_alertes(nouveautes)
            notifier.envoyer(nouveautes, r)
            if r.get("outlook_auto") and self.etat["webaurion"]["succes"]:
                envoyer_outlook()
        finally:
            self.etat.update(en_cours=False, derniere=dt.datetime.now().isoformat(timespec="seconds"))
            COFFRE.maj_reglages(etat={k: v for k, v in self.etat.items() if k != "en_cours"})
            self.verrou.release()
        print(f"[synchro] {self.etat['derniere']} – WebAurion : {self.etat['webaurion']['message']} – "
              f"Moodle : {self.etat['moodle']['message']} – {len(nouveautes)} nouveauté(s)", flush=True)
        return {"ok": True, "nouveautes": len(nouveautes)}

    def _webaurion(self, r: dict, nouveautes: list) -> dict:
        try:
            a = Aurion(r.get("webaurion", WEBAURION))
            a.connexion(r["identifiant"], COFFRE.lire("webaurion"))
            auj = dt.date.today()
            evs = a.planning(auj - dt.timedelta(days=21), auj + dt.timedelta(days=300))
            notes, complet = a.notes()
            prog = sy.lire("programme.json", {"annees": []})
            ancien_pl = sy.lire("planning.json", {"evenements": []})["evenements"]
            tout = sy.fusion_planning(ancien_pl, evs)
            nouveautes += sy.diff_planning(ancien_pl, tout, _titre_ev(prog))
            sy.ecrire("planning.json", {"source": "WebAurion – Mon planning", "extrait_le": dt.datetime.now().isoformat(timespec="minutes"), "evenements": tout})
            anciennes = sy.lire("notes.json", {"notes": []})["notes"]
            if not complet:  # seulement l'année en cours : on garde les notes des années précédentes
                notes = sy.fusion_notes(anciennes, notes)
            inconnus = sy.rattacher_notes(notes, prog, anciennes)
            nouveautes += sy.diff_notes(anciennes, notes)
            sy.ecrire("notes.json", {"source": "WebAurion – Toutes mes notes", "extrait_le": dt.date.today().isoformat(), "notes": notes})
            msg = f"{len(tout)} créneaux, {len(notes)} notes" + (f" ({inconnus} à rattacher)" if inconnus else "")
            return {"succes": True, "message": msg}
        except AurionErreur as e:
            return {"succes": False, "message": str(e)}
        except Exception as e:
            traceback.print_exc()
            return {"succes": False, "message": _erreur_reseau(e, "WebAurion")}

    def _moodle(self, r: dict, nouveautes: list) -> dict:
        ancien = sy.lire("moodle.json", {})
        neuf = {"cours": ancien.get("cours", []), "echeances": ancien.get("echeances", [])}
        msgs, succes = [], True
        jeton = COFFRE.lire("moodle_jeton")
        if jeton:
            try:
                racine = r.get("moodle_racine") or mdl.racine_actuelle(MOODLE)
                m = mdl.Moodle(racine, jeton)
                moi = m.profil()
                cours = [mdl.resume_cours(m, c) for c in m.cours(moi["userid"])]
                depuis = int((dt.datetime.now() - dt.timedelta(days=7)).timestamp())
                neuf = {"racine": racine, "utilisateur": moi.get("fullname"), "cours": cours,
                        "echeances": [mdl.resume_echeance(e) for e in m.echeances(depuis)]}
                msgs.append(f"{len(cours)} cours, {sum(len(c['fichiers']) for c in cours)} documents")
            except mdl.JetonExpire as e:
                succes = False
                msgs.append(str(e))
                if not r.get("moodle_expire_signale"):
                    nouveautes.append(sy.alerte("erreur", "Jeton Moodle expiré", "Clique sur « Connecter Moodle » dans Réglages.", lien="#reglages"))
                    COFFRE.maj_reglages(moodle_expire_signale=True)
            except Exception as e:
                traceback.print_exc()
                succes = False
                msgs.append(_erreur_reseau(e, "Moodle"))
        ical = COFFRE.lire("moodle_ical")
        if ical and (not jeton or not succes):  # le calendrier prend le relais quand le jeton a expiré
            try:
                vus = {e["titre"] + e["date"] for e in neuf["echeances"]}
                for e in mdl.lire_ical(ical):
                    if e["titre"] + e["date"] not in vus:
                        neuf["echeances"].append(e)
                msgs.append("échéances via le calendrier")
                succes = succes or bool(ical)
            except Exception as e:
                msgs.append(_erreur_reseau(e, "calendrier Moodle"))
        neuf["echeances"].sort(key=lambda e: e["date"])
        neuf["extrait_le"] = dt.datetime.now().isoformat(timespec="minutes")
        nouveautes += sy.diff_moodle(ancien, neuf)
        sy.ecrire("moodle.json", neuf)
        return {"succes": succes, "message": " · ".join(msgs) or "—"}

    def boucle(self):
        while True:
            r = COFFRE.reglages()
            if (r.get("identifiant") and COFFRE.lire("webaurion")) or COFFRE.lire("moodle_jeton") or COFFRE.lire("moodle_ical"):
                d = self.etat.get("derniere")
                age = (dt.datetime.now() - dt.datetime.fromisoformat(d)).total_seconds() / 60 if d else 1e9
                if age >= self.intervalle:
                    self.lancer()
            self.reveil.wait(60)
            self.reveil.clear()


def jeton_microsoft() -> str:
    rt = COFFRE.lire("ms_refresh")
    if not rt:
        raise graph.GraphErreur("Connecte d'abord ton compte Microsoft (Réglages › Planning dans Outlook).")
    d = graph.rafraichir(rt)
    if d.get("refresh_token"):
        COFFRE.ecrire("ms_refresh", d["refresh_token"])
    return d["access_token"]


def doublons_microsoft(supprimer: bool) -> dict:
    try:
        jeton = jeton_microsoft()
        maintenant = dt.datetime.now()
        groupes = graph.doublons(graph.evenements(jeton, maintenant.strftime("%Y-%m-%dT%H:%M:%S"),
                                                  (maintenant + dt.timedelta(days=400)).strftime("%Y-%m-%dT%H:%M:%S")))
        a_suppr = [e for g in groupes for e in g[1:]]
        if supprimer:
            for e in a_suppr:
                graph.supprimer(jeton, e["id"])
        ex = [f"{g[0].get('subject')} — {g[0]['start']['dateTime'][8:10]}/{g[0]['start']['dateTime'][5:7]} "
              f"{g[0]['start']['dateTime'][11:16]} (x{len(g)})" for g in groupes[:5]]
        return {"ok": True, "doublons": len(a_suppr), "exemples": ex}
    except graph.GraphErreur as e:
        return {"ok": False, "message": str(e)}
    except Exception as e:
        return {"ok": False, "message": _erreur_reseau(e, "Microsoft")}


CONNEXIONS_MS: dict[str, tuple[str, str]] = {}  # état → (vérificateur, adresse de retour), en mémoire seulement


def envoyer_outlook() -> str:
    prog = sy.lire("programme.json", {"annees": []})
    debut = (dt.date.today() - dt.timedelta(days=30)).isoformat()
    evs = [e for e in sy.lire("planning.json", {"evenements": []})["evenements"] if e["code"] != "COUL" and e["debut"] >= debut]
    msg = outlook.pousser(evs, _titre_ev(prog), _module_de(prog), prog, CONF)
    print("[outlook]", msg, flush=True)
    return msg


def connecter_wifi() -> str:
    r = COFFRE.reglages()
    if not r.get("identifiant") or not COFFRE.lire("webaurion"):
        raise wifi.WifiErreur("Enregistre d'abord tes identifiants WebAurion : ce sont les mêmes que pour le Wi-Fi.")
    try:
        return wifi.connecter(r["identifiant"], COFFRE.lire("webaurion"))
    finally:
        print(f"[wifi] {dt.datetime.now():%H:%M:%S} réseau : {wifi.etat()} | " + " | ".join(wifi.journal), flush=True)


def surveiller_wifi():
    """Reconnecte le Wi-Fi de l'école dès que le portail captif réapparaît (si l'option est activée)."""
    import time
    while True:
        if COFFRE.reglages().get("wifi_auto") and wifi.etat() == "portail":
            try:
                print("[wifi]", connecter_wifi(), flush=True)
            except wifi.WifiErreur as e:
                print("[wifi]", e, flush=True)
        time.sleep(60)


def _erreur_reseau(e: Exception, site: str) -> str:
    if isinstance(e, urllib.error.HTTPError):
        return f"{site} répond {e.code} : le site est peut-être en maintenance."
    if isinstance(e, (urllib.error.URLError, TimeoutError, OSError)):
        return f"{site} injoignable (pas de réseau, VPN ou site en panne)."
    return f"{site} : réponse inattendue ({e.__class__.__name__}). Si ça persiste, le site a peut-être changé."


SYNCHRO = Synchro()


# ---------- lancement au démarrage de Windows ----------
def _raccourci_demarrage() -> Path | None:
    if sys.platform != "win32" or not os.environ.get("APPDATA"):
        return None
    return Path(os.environ["APPDATA"]) / "Microsoft" / "Windows" / "Start Menu" / "Programs" / "Startup" / "Carnet de cours.lnk"


def regler_demarrage(actif: bool) -> str:
    lnk = _raccourci_demarrage()
    if lnk is None:
        return "Disponible seulement sous Windows."
    if not actif:
        lnk.unlink(missing_ok=True)
        return "Le Carnet ne se lancera plus au démarrage de Windows."
    uvw = shutil.which("uvw") or str(Path.home() / ".local" / "bin" / "uvw.exe")
    ps = ("$s=New-Object -ComObject WScript.Shell;$l=$s.CreateShortcut($env:CARNET_LNK);$l.TargetPath=$env:CARNET_UVW;"
          "$l.Arguments='run --offline --gui-script serveur.py';$l.WorkingDirectory=$env:CARNET_DIR;$l.Save()")
    import subprocess
    subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command", ps], timeout=20, capture_output=True,
                   env={**os.environ, "CARNET_LNK": str(lnk), "CARNET_UVW": uvw, "CARNET_DIR": str(RACINE)},
                   creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    return "Le Carnet se lancera au démarrage de Windows (sans ouvrir le navigateur)." if lnk.exists() else "Échec de la création du raccourci."


# ---------- données perso (sauvegarde côté serveur) ----------
def sauver_perso(d: dict):
    sy.ecrire("perso.json", d)
    rep = CONF / "sauvegardes"
    rep.mkdir(parents=True, exist_ok=True)
    jour = rep / f"perso-{dt.date.today().isoformat()}.json"
    shutil.copyfile(sy.DATA / "perso.json", jour)
    for vieux in sorted(rep.glob("perso-*.json"))[:-30]:  # 30 jours de sauvegardes
        vieux.unlink(missing_ok=True)


# ---------- dossier de révision ----------
def dossier_revision(module: dict, cours_ids: list[int]) -> bytes:
    moodle = sy.lire("moodle.json", {"cours": []})
    perso = sy.lire("perso.json", {})
    jeton, buf, total = COFFRE.lire("moodle_jeton"), io.BytesIO(), 0
    cache = sy.DATA / "moodle_fichiers"
    notes = (perso.get("cours", {}).get(module["id"], {}) or {}).get("notes", "")
    sources = []
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for c in [c for c in moodle.get("cours", []) if c["id"] in cours_ids]:
            m = mdl.Moodle(moodle.get("racine", ""), jeton) if jeton else None
            for f in c["fichiers"]:
                if f.get("taille", 0) > 40e6 or total > 150e6:
                    continue
                dest = cache / str(c["id"]) / re.sub(r"[^\w.\- ]", "_", f["nom"])
                stamp = dest.with_suffix(dest.suffix + ".date")
                try:
                    if not (dest.exists() and stamp.exists() and stamp.read_text() == f["modifie"]):
                        if not m:
                            continue
                        dest.parent.mkdir(parents=True, exist_ok=True)
                        dest.write_bytes(m.telecharger(f["fileurl"]))
                        stamp.write_text(f["modifie"])
                    z.write(dest, f"supports/{c['court'] or c['id']}/{f['section'] or 'cours'}/{dest.name}")
                    total += dest.stat().st_size
                    sources.append(f"- {f['section']} › {f['titre']} ({f['nom']})")
                except Exception:
                    continue
        z.writestr("mes-notes.md", f"# Mes notes – {module['nom']}\n\n{notes or '(aucune note prise)'}\n")
        z.writestr("CONSIGNE.md", consigne(module, sources))
    return buf.getvalue()


def consigne(module: dict, sources: list[str]) -> str:
    return f"""# Dossier de révision – {module['nom']}

Coefficient {module.get('coef', '?')} · évaluation : {module.get('eval') or 'non précisée'}

Donne ce dossier (le zip entier, ou les fichiers de `supports/` et `mes-notes.md`) à Claude avec ce message :

---
Voici mes supports de cours et mes notes pour le module « {module['nom']} » ({module.get('eval') or 'évaluation'}).
1. Fais-moi une fiche de révision d'une à deux pages : notions clés, définitions, formules, schémas à connaître, pièges fréquents.
2. Puis un quiz de 10 questions (QCM et questions ouvertes) avec corrigé détaillé, en partant du plus simple au plus difficile.
3. Termine par les 3 points sur lesquels je devrais insister si je n'ai qu'une heure.
Appuie-toi uniquement sur ces documents et signale ce qui te semble manquer.
---

## Contenu
{chr(10).join(sources) or '- (aucun support Moodle téléchargé : connecte Moodle dans Réglages)'}
- mes-notes.md
"""


# ---------- HTTP ----------
class Gestionnaire(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".webmanifest": "application/manifest+json",
                      ".js": "text/javascript", ".json": "application/json"}

    def __init__(self, *a, **k):
        super().__init__(*a, directory=str(RACINE), **k)

    def log_message(self, fmt, *args):
        if not self.path.startswith("/api/"):
            super().log_message(fmt, *args)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        super().end_headers()

    def _json(self, code: int, obj):
        corps = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(corps)))
        self.end_headers()
        self.wfile.write(corps)

    def _meme_origine(self) -> bool:
        orig = self.headers.get("Origin")
        return orig is None or orig.split("://", 1)[-1] == self.headers.get("Host")

    def _etat(self) -> dict:
        r = COFFRE.reglages()
        al = sy.lire("alertes.json", {"alertes": []})["alertes"]
        return {"serveur": True, "version": VERSION, "identifiant": r.get("identifiant"), "intervalle_min": SYNCHRO.intervalle,
                "moodle_connecte": bool(COFFRE.lire("moodle_jeton")), "moodle_ical": bool(COFFRE.lire("moodle_ical")),
                "ntfy": r.get("ntfy", ""), "notif_windows": r.get("notif_windows", True), "windows": sys.platform == "win32",
                "alertes_non_vues": sum(not a["vu"] for a in al),
                "microsoft_connecte": bool(COFFRE.lire("ms_refresh")), "ms_message": r.get("ms_message"),
                "wifi_auto": bool(r.get("wifi_auto")), "outlook_auto": bool(r.get("outlook_auto")),
                "demarrage": bool(_raccourci_demarrage() and _raccourci_demarrage().exists()), **SYNCHRO.etat}

    def do_GET(self):
        u = urllib.parse.urlparse(self.path)
        chemin, q = u.path, urllib.parse.parse_qs(u.query)
        if chemin == "/" and "state" in q:  # retour de la page de connexion Microsoft
            etat = q["state"][0]
            if etat in CONNEXIONS_MS:
                verif, retour = CONNEXIONS_MS.pop(etat)
                try:
                    if "code" not in q:
                        raise graph.GraphErreur(graph._explication({"error_description": (q.get("error_description") or ["Connexion annulée"])[0]}))
                    COFFRE.ecrire("ms_refresh", graph.echanger_code(q["code"][0], retour, verif)["refresh_token"])
                    COFFRE.maj_reglages(ms_message="Compte Microsoft connecté.")
                except Exception as e:
                    COFFRE.maj_reglages(ms_message=str(e))
            self.send_response(302)
            self.send_header("Location", "/#reglages")
            self.end_headers()
            return
        if chemin == "/planning.ics":
            prog = sy.lire("programme.json", {"annees": []})
            evs = [e for e in sy.lire("planning.json", {"evenements": []})["evenements"]
                   if e["code"] not in ("COUL",) and e["debut"] >= (dt.date.today() - dt.timedelta(days=60)).isoformat()]
            corps = outlook.ics(evs, _titre_ev(prog), _module_de(prog), prog).encode()
            self.send_response(200)
            self.send_header("Content-Type", "text/calendar; charset=utf-8")
            self.send_header("Content-Length", str(len(corps)))
            self.end_headers()
            self.wfile.write(corps)
            return
        if chemin == "/api/etat":
            return self._json(200, self._etat())
        if chemin == "/api/alertes":
            return self._json(200, sy.lire("alertes.json", {"alertes": []}))
        if chemin == "/api/perso":
            return self._json(200, sy.lire("perso.json", {}))
        if chemin == "/api/dossier":
            prog = sy.lire("programme.json", {"annees": []})
            mods = {m["id"]: m for a in prog["annees"] for s in a["semestres"] for ue in s["ues"] for m in ue["modules"]}
            mod = mods.get((q.get("module") or [""])[0])
            if not mod:
                return self._json(404, {"ok": False, "message": "Module inconnu"})
            ids = [int(x) for x in (q.get("cours") or [""])[0].split(",") if x.isdigit()]
            corps = dossier_revision(mod, ids)
            nom = re.sub(r"[^\w\-]+", "-", mod["nom"]).strip("-")[:60]
            self.send_response(200)
            self.send_header("Content-Type", "application/zip")
            self.send_header("Content-Disposition", f'attachment; filename="revision-{nom}.zip"')
            self.send_header("Content-Length", str(len(corps)))
            self.end_headers()
            self.wfile.write(corps)
            return
        if chemin.startswith(("/.git", "/serveur.py", "/scripts", "/data/perso", "/data/moodle_fichiers", "/tests")) or chemin.endswith(".tmp"):
            return self.send_error(404)
        return super().do_GET()

    def do_POST(self):
        if not self._meme_origine():
            return self._json(403, {"ok": False, "message": "Origine refusée"})
        try:
            n = int(self.headers.get("Content-Length") or 0)
            corps = json.loads(self.rfile.read(n) or b"{}") if n < 2_000_000 else {}
        except json.JSONDecodeError:
            return self._json(400, {"ok": False, "message": "JSON invalide"})
        r = COFFRE.reglages()
        chemin = self.path.split("?")[0]
        if chemin == "/api/identifiants":
            ident, mdp = str(corps.get("identifiant", "")).strip(), str(corps.get("mot_de_passe", ""))
            if not ident or not mdp:
                return self._json(400, {"ok": False, "message": "Identifiant et mot de passe requis"})
            try:
                Aurion(r.get("webaurion", WEBAURION)).connexion(ident, mdp)
            except AurionErreur as e:
                return self._json(200, {"ok": False, "message": str(e)})
            except Exception as e:
                return self._json(200, {"ok": False, "message": _erreur_reseau(e, "WebAurion")})
            lieu = COFFRE.ecrire("webaurion", mdp)
            COFFRE.maj_reglages(identifiant=ident, stockage=lieu)
            threading.Thread(target=SYNCHRO.lancer, daemon=True).start()
            return self._json(200, {"ok": True, "message": f"Connexion réussie. Identifiants enregistrés ({lieu})."})
        if chemin == "/api/oublier":
            COFFRE.effacer("webaurion")
            COFFRE.maj_reglages(identifiant=None, stockage=None)
            return self._json(200, {"ok": True, "message": "Identifiants effacés"})
        if chemin == "/api/synchroniser":
            threading.Thread(target=SYNCHRO.lancer, daemon=True).start()
            return self._json(202, {"ok": True, "message": "Synchronisation lancée"})
        if chemin == "/api/reglages":
            maj = {}
            if "intervalle_min" in corps:
                maj["intervalle_min"] = max(INTERVALLE_MIN, int(corps["intervalle_min"]))
            if "ntfy" in corps:
                u = str(corps["ntfy"]).strip()
                if u and not u.startswith("https://"):
                    return self._json(400, {"ok": False, "message": "L'adresse ntfy doit commencer par https://"})
                maj["ntfy"] = u
            if "notif_windows" in corps:
                maj["notif_windows"] = bool(corps["notif_windows"])
            COFFRE.maj_reglages(**maj)
            SYNCHRO.reveil.set()
            return self._json(200, {"ok": True})
        if chemin == "/api/notifier/test":
            notifier.envoyer([sy.alerte("test", "Carnet de cours", "Les notifications fonctionnent.")], COFFRE.reglages())
            return self._json(200, {"ok": True})
        if chemin == "/api/moodle/connecter":
            try:
                racine = mdl.racine_actuelle(MOODLE)
            except Exception as e:
                return self._json(200, {"ok": False, "message": _erreur_reseau(e, "Moodle")})
            p = mdl.nouveau_passeport()
            COFFRE.maj_reglages(moodle_racine=racine, moodle_passeport=p)
            return self._json(200, {"ok": True, "url": mdl.lien_lancement(racine, p)})
        if chemin == "/api/moodle/jeton":
            try:
                jeton = recevoir_jeton(str(corps.get("valeur", "")).strip())
            except mdl.MoodleErreur as e:
                return self._json(200, {"ok": False, "message": str(e)})
            return self._json(200, {"ok": True, "message": "Moodle connecté" if jeton else "?"})
        if chemin == "/api/moodle/ical":
            u = str(corps.get("url", "")).strip()
            if not u:
                COFFRE.effacer("moodle_ical")
                return self._json(200, {"ok": True, "message": "Calendrier retiré"})
            try:
                n = len(mdl.lire_ical(u))
            except Exception as e:
                return self._json(200, {"ok": False, "message": f"Calendrier illisible : {e}"})
            COFFRE.ecrire("moodle_ical", u)
            threading.Thread(target=SYNCHRO.lancer, daemon=True).start()
            return self._json(200, {"ok": True, "message": f"Calendrier enregistré ({n} évènements)."})
        if chemin == "/api/moodle/oublier":
            COFFRE.effacer("moodle_jeton")
            return self._json(200, {"ok": True, "message": "Moodle déconnecté"})
        if chemin == "/api/perso":
            if not isinstance(corps, dict) or not isinstance(corps.get("taches", []), list):
                return self._json(400, {"ok": False, "message": "Données invalides"})
            sauver_perso(corps)
            return self._json(200, {"ok": True})
        if chemin == "/api/alertes/vu":
            sy.marquer_vues(corps.get("ids"))
            return self._json(200, {"ok": True})
        if chemin == "/api/microsoft/connecter":
            retour = f"http://localhost:{self.server.server_address[1]}"
            lien, etat, verif = graph.lien_connexion(retour)
            CONNEXIONS_MS.clear()
            CONNEXIONS_MS[etat] = (verif, retour)
            COFFRE.maj_reglages(ms_message="En attente de ta connexion…")
            return self._json(200, {"ok": True, "url": lien})
        if chemin == "/api/microsoft/oublier":
            COFFRE.effacer("ms_refresh")
            COFFRE.maj_reglages(ms_message=None)
            return self._json(200, {"ok": True, "message": "Compte Microsoft déconnecté"})
        if chemin == "/api/outlook/doublons" and COFFRE.lire("ms_refresh"):  # nouvel Outlook / Microsoft 365
            return self._json(200, doublons_microsoft(bool(corps.get("supprimer"))))
        if chemin == "/api/outlook/doublons":  # Outlook classique : même règle que graph.doublons, sur les rendez-vous à venir
            return self._json(200, outlook.doublons(bool(corps.get("supprimer")), dt.datetime.now().strftime("%Y-%m-%dT%H:%M"), graph.doublons))
        if chemin == "/api/outlook":
            if "auto" in corps:
                COFFRE.maj_reglages(outlook_auto=bool(corps["auto"]))
                return self._json(200, {"ok": True, "message": "Envoi automatique vers Outlook " + ("activé" if corps["auto"] else "désactivé")})
            return self._json(200, {"ok": True, "message": envoyer_outlook()})
        if chemin == "/api/wifi":
            if "auto" in corps:
                COFFRE.maj_reglages(wifi_auto=bool(corps["auto"]))
                return self._json(200, {"ok": True, "message": "Reconnexion automatique " + ("activée" if corps["auto"] else "désactivée")})
            try:
                return self._json(200, {"ok": True, "message": connecter_wifi()})
            except wifi.WifiErreur as e:
                return self._json(200, {"ok": False, "message": str(e)})
        if chemin == "/api/demarrage":
            return self._json(200, {"ok": True, "message": regler_demarrage(bool(corps.get("actif")))})
        if chemin == "/api/arreter":
            self._json(200, {"ok": True, "message": "Serveur arrêté"})
            threading.Thread(target=self.server.shutdown, daemon=True).start()
            return
        return self._json(404, {"ok": False, "message": "Inconnu"})


def recevoir_jeton(valeur: str) -> str:
    """Accepte le lien de retour moodlemobile://token=… (vérifié) ou un jeton collé à la main."""
    r = COFFRE.reglages()
    if valeur.startswith(mdl.SCHEMA + "://"):
        if not r.get("moodle_passeport"):
            raise mdl.MoodleErreur("Clique d'abord sur « Connecter Moodle » dans l'appli.")
        jeton = mdl.lire_retour_lancement(valeur, r["moodle_racine"], r["moodle_passeport"])
    elif re.fullmatch(r"[0-9a-f]{32}", valeur):
        jeton = valeur
    else:
        raise mdl.MoodleErreur("Ce n'est ni un lien moodlemobile:// ni un jeton Moodle (32 caractères).")
    racine = r.get("moodle_racine") or mdl.racine_actuelle(MOODLE)
    try:
        mdl.Moodle(racine, jeton).profil()
    except mdl.JetonExpire:
        raise mdl.MoodleErreur("Moodle refuse ce jeton.")
    COFFRE.ecrire("moodle_jeton", jeton)
    COFFRE.maj_reglages(moodle_racine=racine, moodle_passeport=None, moodle_expire_signale=False)
    threading.Thread(target=SYNCHRO.lancer, daemon=True).start()
    return jeton


def _etat_distant(port: int) -> dict | None:
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/etat", timeout=2) as r:
            d = json.load(r)
            return d if d.get("serveur") is True else None
    except Exception:
        return None


def _deja_lance(port: int) -> bool:
    return _etat_distant(port) is not None


def _remplacer_ancien(port: int, version: str = VERSION) -> bool:
    """Un serveur d'une version précédente tourne encore (après un git pull) : on l'arrête."""
    d = _etat_distant(port)
    if not d or d.get("version") == version:
        return False
    print(f"Ancienne version du serveur ({d.get('version', '1-2')}) : remplacement par la version {version}.", flush=True)
    try:
        urllib.request.urlopen(urllib.request.Request(f"http://127.0.0.1:{port}/api/arreter", data=b"{}",
                                                      headers={"Content-Type": "application/json"}), timeout=5)
    except Exception:
        pass
    import time
    for _ in range(50):
        if not _deja_lance(port):
            time.sleep(0.5)
            return True
        time.sleep(0.2)
    return False


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--hote", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=8000)
    ap.add_argument("--ouvrir", action="store_true", help="ouvre l'appli dans le navigateur")
    ap.add_argument("--jeton", help="lien moodlemobile://token=… renvoyé par Moodle")
    ap.add_argument("--wifi", action="store_true", help="se connecte au Wi-Fi de l'école puis s'arrête")
    args = ap.parse_args()
    url = f"http://localhost:{args.port}"

    _migrer()

    if args.wifi:  # raccourci « Wi-Fi EAE » : pas besoin du serveur
        try:
            ok, msg = True, connecter_wifi()
        except wifi.WifiErreur as e:
            ok, msg = False, str(e)
        notifier.windows("Wi-Fi de l'école", ("✓ " if ok else "✗ ") + msg)
        print("[wifi]", msg)
        return

    if args.jeton:  # appelé par Windows après la connexion Moodle
        try:
            if _deja_lance(args.port):
                req = urllib.request.Request(url + "/api/moodle/jeton", data=json.dumps({"valeur": args.jeton}).encode(),
                                             headers={"Content-Type": "application/json"})
                rep = json.load(urllib.request.urlopen(req, timeout=60))
                ok, msg = rep.get("ok"), rep.get("message")
            else:
                recevoir_jeton(args.jeton)
                ok, msg = True, "Moodle connecté"
        except Exception as e:
            ok, msg = False, str(e)
        notifier.windows("Carnet de cours", ("✓ " if ok else "✗ ") + (msg or ""))
        print("[moodle]", msg)
        if ok:
            webbrowser.open(url + "/#reglages")
        return

    _remplacer_ancien(args.port)
    if _deja_lance(args.port):
        if args.ouvrir:
            webbrowser.open(url)
        print("Serveur déjà lancé :", url)
        return
    if args.hote not in ("127.0.0.1", "localhost"):
        print("⚠  Serveur ouvert au réseau : toute personne du réseau peut voir tes notes et lancer une synchro.")
    try:
        serveur = ThreadingHTTPServer((args.hote, args.port), Gestionnaire)
    except OSError as e:
        print(f"Port {args.port} occupé par un autre programme ({e}). Essaie --port 8080.")
        sys.exit(1)
    threading.Thread(target=SYNCHRO.boucle, daemon=True).start()
    threading.Thread(target=surveiller_wifi, daemon=True).start()
    print(f"Carnet de cours sur {url}  (Ctrl+C pour arrêter)", flush=True)
    print("Secrets :", "trousseau du système (keyring)" if keyring else f"{Coffre.fichier} (droits 600)", flush=True)
    if args.ouvrir:
        threading.Timer(0.5, webbrowser.open, args=(url,)).start()
    try:
        serveur.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
