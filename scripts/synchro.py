"""Écriture des données synchronisées (data/*.json) et détection des nouveautés entre deux synchros."""
from __future__ import annotations

import datetime as dt
import json
import secrets
from pathlib import Path

DATA = Path(__file__).resolve().parent.parent / "data"
MAX_ALERTES = 300


def lire(nom: str, defaut):
    f = DATA / nom
    try:
        return json.loads(f.read_text(encoding="utf-8")) if f.exists() else defaut
    except (OSError, json.JSONDecodeError):
        return defaut


def ecrire(nom: str, contenu):
    DATA.mkdir(exist_ok=True)
    tmp = DATA / (nom + ".tmp")
    tmp.write_text(json.dumps(contenu, ensure_ascii=False, indent=1), encoding="utf-8")
    tmp.replace(DATA / nom)


def _maintenant() -> str:
    return dt.datetime.now().isoformat(timespec="minutes")


def _fr(iso: str) -> str:
    try:
        d = dt.datetime.fromisoformat(iso)
    except ValueError:
        return iso
    jours = ["lun.", "mar.", "mer.", "jeu.", "ven.", "sam.", "dim."]
    return f"{jours[d.weekday()]} {d.day}/{d.month:02d} {d.hour:02d}h{d.minute:02d}"


# ---------- planning ----------
def _cle_ev(e: dict) -> tuple:
    return (e["debut"], e["code"], e.get("groupe", ""))


def fusion_planning(ancien: list[dict], neufs: list[dict]) -> list[dict]:
    """WebAurion ne renvoie qu'une fenêtre : on garde l'historique plus ancien et on remplace le reste."""
    debut = min((e["debut"] for e in neufs), default="9999")
    garde = [e for e in ancien if e["debut"] < debut]
    vus, uniques = set(), []
    for e in neufs:
        if _cle_ev(e) not in vus:
            vus.add(_cle_ev(e))
            uniques.append(e)
    return sorted(garde + uniques, key=lambda e: e["debut"])


def diff_planning(ancien: list[dict], neuf: list[dict], titre, jours: int = 30) -> list[dict]:
    """Créneaux ajoutés, supprimés ou déplacés de salle dans les `jours` prochains jours."""
    now = dt.datetime.now().isoformat(timespec="minutes")
    lim = (dt.datetime.now() + dt.timedelta(days=jours)).isoformat(timespec="minutes")
    dans = lambda e: now <= e["debut"] <= lim and e["code"] not in ("TPA", "COUL")  # noqa: E731
    a = {_cle_ev(e): e for e in ancien if dans(e)}
    n = {_cle_ev(e): e for e in neuf if dans(e)}
    if not a:  # première synchro : pas d'alerte en rafale
        return []
    sortie = []
    for k in n.keys() - a.keys():
        e = n[k]
        examen = e.get("type", "").startswith("CO_")
        sortie.append(alerte("controle" if examen else "planning",
                             ("Nouveau contrôle : " if examen else "Nouveau créneau : ") + titre(e),
                             f"{_fr(e['debut'])}{' · ' + e['salle'] if e.get('salle') else ''}", lien="#planning"))
    for k in a.keys() - n.keys():
        e = a[k]
        sortie.append(alerte("planning", "Créneau retiré : " + titre(e), _fr(e["debut"]), lien="#planning"))
    for k in a.keys() & n.keys():
        if a[k].get("salle") != n[k].get("salle") and n[k].get("salle"):
            sortie.append(alerte("planning", "Changement de salle : " + titre(n[k]),
                                 f"{_fr(n[k]['debut'])} · {a[k].get('salle') or '?'} → {n[k]['salle']}", lien="#planning"))
    return sortie


# ---------- notes ----------
def rattacher_notes(notes: list[dict], programme: dict, anciennes: list[dict]) -> int:
    par_code = {}
    for a in programme.get("annees", []):
        for s in a["semestres"]:
            for ue in s["ues"]:
                for m in ue["modules"]:
                    for c in m.get("notes_aurion", []):
                        par_code[c] = m["id"]
    connus = {n.get("code"): n.get("module") for n in anciennes}
    inconnus = 0
    for n in notes:
        n["module"] = par_code.get(n["code"]) or connus.get(n["code"])
        inconnus += not n["module"]
    return inconnus


def fusion_notes(anciennes: list[dict], neuves: list[dict]) -> list[dict]:
    codes = {n["code"] for n in neuves}
    return [dict(n) for n in anciennes if n.get("code") not in codes] + neuves


def diff_notes(anciennes: list[dict], neuves: list[dict]) -> list[dict]:
    if not anciennes:
        return []
    a = {n["code"]: n for n in anciennes}
    sortie = []
    for n in neuves:
        v = n.get("note")
        txt = f"{v:.2f}".replace(".", ",") + "/20" if isinstance(v, (int, float)) else (n.get("absence") or "sans note")
        if n["code"] not in a:
            sortie.append(alerte("note", "Nouvelle note : " + (n.get("libelle") or n["code"]), txt, lien="#notes"))
        elif a[n["code"]].get("note") != v:
            sortie.append(alerte("note", "Note modifiée : " + (n.get("libelle") or n["code"]), txt, lien="#notes"))
    return sortie


# ---------- Moodle ----------
def diff_moodle(ancien: dict, neuf: dict) -> list[dict]:
    if not ancien.get("cours"):
        return []
    sortie = []
    vus = {(c["id"], f["fileurl"]): f.get("modifie") for c in ancien["cours"] for f in c["fichiers"]}
    for c in neuf.get("cours", []):
        nouveaux = [f for f in c["fichiers"] if (c["id"], f["fileurl"]) not in vus]
        if nouveaux:
            noms = ", ".join(f["nom"] for f in nouveaux[:3]) + (f" et {len(nouveaux) - 3} autres" if len(nouveaux) > 3 else "")
            sortie.append(alerte("moodle", f"Moodle · {c['nom']} : {len(nouveaux)} nouveau{'x' if len(nouveaux) > 1 else ''} document{'s' if len(nouveaux) > 1 else ''}",
                                 noms, lien="#cours"))
    a = {e["id"] for e in ancien.get("echeances", [])}
    for e in neuf.get("echeances", []):
        if e["id"] not in a:
            sortie.append(alerte("echeance", "À rendre : " + e["titre"], f"{_fr(e['date'])} · {e.get('cours', '')}", lien="#devoirs"))
    return sortie


# ---------- alertes ----------
def alerte(type_: str, titre: str, texte: str = "", lien: str = "") -> dict:
    return {"id": secrets.token_hex(5), "date": _maintenant(), "type": type_, "titre": titre, "texte": texte,
            "lien": lien, "vu": False}


def ajouter_alertes(nouvelles: list[dict]) -> list[dict]:
    if not nouvelles:
        return []
    toutes = nouvelles + lire("alertes.json", {"alertes": []})["alertes"]
    ecrire("alertes.json", {"alertes": toutes[:MAX_ALERTES]})
    return nouvelles


def marquer_vues(ids: list[str] | None = None):
    d = lire("alertes.json", {"alertes": []})
    for a in d["alertes"]:
        if ids is None or a["id"] in ids:
            a["vu"] = True
    ecrire("alertes.json", d)
