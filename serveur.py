#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.10"
# dependencies = ["keyring>=25"]
# ///
"""Serveur local du Carnet de cours : sert l'appli et synchronise WebAurion à intervalle régulier.

    uv run serveur.py                  # http://localhost:8000, accessible seulement depuis cet ordinateur
    uv run serveur.py --port 8080
    uv run serveur.py --hote 0.0.0.0   # accessible depuis le réseau local (ex. Raspberry Pi) — voir README
    uv run serveur.py --ouvrir         # ouvre aussi le navigateur (utilisé par le raccourci)

uv installe tout seul Python et la dépendance `keyring` (déclarées ci-dessus, PEP 723).

Les identifiants saisis dans l'appli sont stockés hors du dépôt : dans le trousseau du système
(Gestionnaire d'identifiants Windows, via `keyring`), sinon dans ~/.config/carnet-cours/identifiants.json (lisible par toi seul).
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import sys
import threading
import time
import traceback
import urllib.request
import webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

RACINE = Path(__file__).resolve().parent
DATA = RACINE / "data"
CONF = Path(os.environ.get("CARNET_CONF", Path.home() / ".config" / "carnet-cours"))
sys.path.insert(0, str(RACINE / "scripts"))
from aurion import Aurion, AurionErreur  # noqa: E402

try:
    import keyring  # type: ignore
except Exception:  # pragma: no cover
    keyring = None

SERVICE = "carnet-cours-webaurion"
INTERVALLE_MIN = 30


# ---------- identifiants ----------
class Coffre:
    fichier = CONF / "identifiants.json"

    @staticmethod
    def _proteger():
        CONF.mkdir(parents=True, exist_ok=True)
        os.chmod(CONF, 0o700)

    def lire(self) -> tuple[str, str] | None:
        ident = self.reglages().get("identifiant")
        if not ident:
            return None
        if keyring:
            mdp = keyring.get_password(SERVICE, ident)
            if mdp:
                return ident, mdp
        if self.fichier.exists():
            d = json.loads(self.fichier.read_text())
            if d.get("identifiant") == ident and d.get("mot_de_passe"):
                return ident, d["mot_de_passe"]
        return None

    def ecrire(self, ident: str, mdp: str) -> str:
        self._proteger()
        lieu = "fichier"
        if keyring:
            try:
                keyring.set_password(SERVICE, ident, mdp)
                lieu = "trousseau"
                self.fichier.unlink(missing_ok=True)
            except Exception:
                lieu = "fichier"
        if lieu == "fichier":
            fd = os.open(self.fichier, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
            with os.fdopen(fd, "w") as f:
                json.dump({"identifiant": ident, "mot_de_passe": mdp}, f)
        self.maj_reglages(identifiant=ident, stockage=lieu)
        return lieu

    def effacer(self):
        ident = self.reglages().get("identifiant")
        if keyring and ident:
            try:
                keyring.delete_password(SERVICE, ident)
            except Exception:
                pass
        self.fichier.unlink(missing_ok=True)
        self.maj_reglages(identifiant=None, stockage=None)

    # réglages non secrets (intervalle, dernier état)
    def reglages(self) -> dict:
        f = CONF / "reglages.json"
        return json.loads(f.read_text()) if f.exists() else {}

    def maj_reglages(self, **kv):
        self._proteger()
        r = self.reglages()
        r.update(kv)
        (CONF / "reglages.json").write_text(json.dumps(r, ensure_ascii=False, indent=1))


COFFRE = Coffre()


# ---------- synchronisation ----------
class Synchro:
    def __init__(self):
        self.verrou = threading.Lock()
        self.reveil = threading.Event()
        self.etat = {"en_cours": False, "derniere": None, "succes": None, "message": "Jamais synchronisé",
                     **COFFRE.reglages().get("etat", {})}
        self.etat["en_cours"] = False

    @property
    def intervalle(self) -> int:
        return max(INTERVALLE_MIN, int(COFFRE.reglages().get("intervalle_min", 120)))

    def lancer(self) -> dict:
        if not self.verrou.acquire(blocking=False):
            return {"ok": False, "message": "Une synchronisation est déjà en cours."}
        try:
            self.etat.update(en_cours=True)
            cred = COFFRE.lire()
            if not cred:
                raise AurionErreur("Aucun identifiant enregistré.")
            a = Aurion(COFFRE.reglages().get("webaurion", "https://webaurion.ecole-air.fr"))
            a.connexion(*cred)
            auj = dt.date.today()
            evs = a.planning(auj - dt.timedelta(days=21), auj + dt.timedelta(days=300))
            notes = a.notes()
            n_ev = ecrire_planning(evs)
            n_no, inconnus = ecrire_notes(notes)
            msg = f"{n_ev} créneaux, {n_no} notes" + (f" ({inconnus} non rattachées à un module)" if inconnus else "")
            self.etat.update(succes=True, message=msg)
        except AurionErreur as e:
            self.etat.update(succes=False, message=str(e))
        except Exception as e:  # réseau, changement de page…
            traceback.print_exc()
            self.etat.update(succes=False, message=f"Erreur : {e.__class__.__name__} – {e}")
        finally:
            self.etat.update(en_cours=False, derniere=dt.datetime.now().isoformat(timespec="seconds"))
            COFFRE.maj_reglages(etat={k: v for k, v in self.etat.items() if k != "en_cours"})
            self.verrou.release()
        print(f"[synchro] {self.etat['derniere']} – {self.etat['message']}", flush=True)
        return {"ok": self.etat["succes"], "message": self.etat["message"]}

    def boucle(self):
        while True:
            if COFFRE.lire():
                derniere = self.etat.get("derniere")
                age = (dt.datetime.now() - dt.datetime.fromisoformat(derniere)).total_seconds() / 60 if derniere else 1e9
                if age >= self.intervalle:
                    self.lancer()
            self.reveil.wait(60)
            self.reveil.clear()


SYNCHRO = Synchro()


def _lire(nom: str, defaut: dict) -> dict:
    f = DATA / nom
    return json.loads(f.read_text(encoding="utf-8")) if f.exists() else defaut


def _ecrire(nom: str, contenu: dict):
    DATA.mkdir(exist_ok=True)
    tmp = DATA / (nom + ".tmp")
    tmp.write_text(json.dumps(contenu, ensure_ascii=False, indent=1), encoding="utf-8")
    tmp.replace(DATA / nom)


def ecrire_planning(evs: list[dict]) -> int:
    """Remplace la période renvoyée par WebAurion et garde l'historique plus ancien."""
    ancien = _lire("planning.json", {"evenements": []})["evenements"]
    debut = min((e["debut"] for e in evs), default="9999")
    garde = [e for e in ancien if e["debut"] < debut]
    vus, neufs = set(), []
    for e in evs:
        cle = (e["debut"], e["code"], e["groupe"])
        if cle not in vus:
            vus.add(cle)
            neufs.append(e)
    tout = sorted(garde + neufs, key=lambda e: e["debut"])
    _ecrire("planning.json", {"source": "WebAurion – Mon planning",
                              "extrait_le": dt.datetime.now().isoformat(timespec="minutes"), "evenements": tout})
    return len(tout)


def ecrire_notes(notes: list[dict]) -> tuple[int, int]:
    """Rattache chaque note à un module via `notes_aurion` du programme, ou via un rattachement déjà connu."""
    prog = _lire("programme.json", {"annees": []})
    par_code = {}
    for a in prog.get("annees", []):
        for s in a["semestres"]:
            for ue in s["ues"]:
                for m in ue["modules"]:
                    for c in m.get("notes_aurion", []):
                        par_code[c] = m["id"]
    anciens = {n.get("code"): n.get("module") for n in _lire("notes.json", {"notes": []})["notes"]}
    sortie, inconnus = [], 0
    for n in notes:
        n["module"] = par_code.get(n["code"]) or anciens.get(n["code"])
        if not n["module"]:
            inconnus += 1
        sortie.append({k: v for k, v in n.items() if v not in ("", None) or k in ("module", "note")})
    _ecrire("notes.json", {"source": "WebAurion – Toutes mes notes", "extrait_le": dt.date.today().isoformat(),
                           "notes": sortie})
    return len(sortie), inconnus


# ---------- HTTP ----------
class Gestionnaire(SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=str(RACINE), **k)

    def log_message(self, fmt, *args):
        if self.path.startswith("/api/"):
            return
        super().log_message(fmt, *args)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def _json(self, code: int, obj: dict):
        corps = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(corps)))
        self.end_headers()
        self.wfile.write(corps)

    def _meme_origine(self) -> bool:
        # bloque les requêtes envoyées par un autre site ouvert dans le navigateur
        orig = self.headers.get("Origin")
        return orig is None or orig.split("://", 1)[-1] == self.headers.get("Host")

    def do_GET(self):
        chemin = self.path.split("?")[0]
        if chemin == "/api/etat":
            r = COFFRE.reglages()
            return self._json(200, {"serveur": True, "identifiant": r.get("identifiant"), "stockage": r.get("stockage"),
                                    "intervalle_min": SYNCHRO.intervalle, **SYNCHRO.etat})
        if chemin.startswith(("/.git", "/serveur.py")) or chemin.endswith(".tmp"):
            return self.send_error(404)
        return super().do_GET()

    def do_POST(self):
        if not self._meme_origine():
            return self._json(403, {"ok": False, "message": "Origine refusée"})
        try:
            n = int(self.headers.get("Content-Length") or 0)
            corps = json.loads(self.rfile.read(n) or b"{}") if n < 10_000 else {}
        except json.JSONDecodeError:
            return self._json(400, {"ok": False, "message": "JSON invalide"})
        chemin = self.path.split("?")[0]
        if chemin == "/api/identifiants":
            ident, mdp = str(corps.get("identifiant", "")).strip(), str(corps.get("mot_de_passe", ""))
            if not ident or not mdp:
                return self._json(400, {"ok": False, "message": "Identifiant et mot de passe requis"})
            try:  # on vérifie avant d'enregistrer
                Aurion(COFFRE.reglages().get("webaurion", "https://webaurion.ecole-air.fr")).connexion(ident, mdp)
            except AurionErreur as e:
                return self._json(200, {"ok": False, "message": str(e)})
            except Exception as e:
                return self._json(200, {"ok": False, "message": f"WebAurion injoignable : {e}"})
            lieu = COFFRE.ecrire(ident, mdp)
            threading.Thread(target=SYNCHRO.lancer, daemon=True).start()
            return self._json(200, {"ok": True, "message": f"Connexion réussie. Identifiants enregistrés ({lieu}).", "stockage": lieu})
        if chemin == "/api/oublier":
            COFFRE.effacer()
            return self._json(200, {"ok": True, "message": "Identifiants effacés"})
        if chemin == "/api/synchroniser":
            threading.Thread(target=SYNCHRO.lancer, daemon=True).start()
            return self._json(202, {"ok": True, "message": "Synchronisation lancée"})
        if chemin == "/api/arreter":
            self._json(200, {"ok": True, "message": "Serveur arrêté"})
            threading.Thread(target=self.server.shutdown, daemon=True).start()
            return
        if chemin == "/api/reglages":
            if "intervalle_min" in corps:
                COFFRE.maj_reglages(intervalle_min=max(INTERVALLE_MIN, int(corps["intervalle_min"])))
                SYNCHRO.reveil.set()
            return self._json(200, {"ok": True, "intervalle_min": SYNCHRO.intervalle})
        return self._json(404, {"ok": False, "message": "Inconnu"})


def _deja_lance(port: int) -> bool:
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/etat", timeout=2) as r:
            return json.load(r).get("serveur") is True
    except Exception:
        return False


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--hote", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=8000)
    ap.add_argument("--ouvrir", action="store_true", help="ouvre l'appli dans le navigateur")
    args = ap.parse_args()
    url = f"http://localhost:{args.port}"

    # Lancé sans console (pythonw) : la sortie part dans un journal au lieu de faire planter le serveur.
    if sys.stdout is None or sys.stderr is None:
        CONF.mkdir(parents=True, exist_ok=True)
        journal = open(CONF / "serveur.log", "a", encoding="utf-8", buffering=1)
        sys.stdout = sys.stderr = journal

    if _deja_lance(args.port):  # double-clic alors que le serveur tourne déjà : on ouvre juste l'appli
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
    print(f"Carnet de cours sur {url}  (Ctrl+C pour arrêter)", flush=True)
    print("Stockage des identifiants :", "trousseau du système (keyring)" if keyring else f"{Coffre.fichier} (droits 600)", flush=True)
    if args.ouvrir:
        threading.Timer(0.5, webbrowser.open, args=(url,)).start()
    try:
        serveur.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
