"""Planning au format iCalendar pour Outlook : une catégorie par matière, « Contrôle » (rouge) pour tous les contrôles."""
from __future__ import annotations

import datetime as dt
import hashlib
import json
import os
import re
import subprocess
import sys

CONTROLE = "Contrôle"
# Couleurs Outlook (OlCategoryColor) pour les matières : le rouge (1) est réservé aux contrôles.
PALETTE = [8, 5, 9, 6, 2, 23, 20, 24, 4, 21, 3, 17, 19, 22, 10, 11, 18, 25, 12, 16]
GRIS, OLIVE = 13, 7
AUTRES = {"TPA": GRIS, "COUL": GRIS, "VACANCES": GRIS, "SPORT": OLIVE, "SPORT_COMP": OLIVE, "CROSS_EVEN": OLIVE}


def categories(prog: dict) -> dict[str, int]:
    """Nom de catégorie → couleur. Ordre fixe (celui du programme) : une matière garde sa couleur d'une synchro à l'autre."""
    cats, i = {CONTROLE: 1}, 0
    for a in prog.get("annees", []):
        for s in a["semestres"]:
            for ue in s["ues"]:
                for m in ue["modules"]:
                    nom = nom_court(m["nom"])
                    if nom not in cats:
                        cats[nom] = PALETTE[i % len(PALETTE)]
                        i += 1
    for code, lib in prog.get("libelles_aurion", {}).items():  # TPA, sport, conférences… : gris ou olive
        cats.setdefault(lib, AUTRES.get(code, GRIS))
    return cats


def nom_court(nom: str) -> str:
    return re.sub(r"\s*\(.*?\)", "", nom).replace("Mineure I – ", "").replace("Mineure II – ", "").strip()


def _txt(v: str) -> str:
    return str(v).replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,").replace("\n", "\\n")


def _plier(ligne: str) -> str:
    """RFC 5545 : lignes de 75 octets maximum, suite précédée d'un espace."""
    b, out = ligne.encode(), []
    while len(b) > 75:
        coupe = 75 if not out else 74
        while (b[coupe] & 0xC0) == 0x80:  # ne pas couper un caractère UTF-8
            coupe -= 1
        out.append(b[:coupe].decode())
        b = b[coupe:]
    out.append(b.decode())
    return "\r\n ".join(out)


def _utc(s: str) -> str:
    # heure locale de la machine (Paris) → UTC : évite un VTIMEZONE que tous les Outlook ne lisent pas pareil
    return dt.datetime.fromisoformat(s).astimezone(dt.timezone.utc).strftime("%Y%m%dT%H%M%SZ")


def ics(evenements: list[dict], titre, module_de, prog: dict) -> str:
    """titre(e) → intitulé lisible ; module_de(e) → nom du module ou None."""
    lib = prog.get("libelles_aurion", {})
    lignes = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Carnet de cours//FR", "CALSCALE:GREGORIAN",
              "X-WR-CALNAME:Carnet de cours (EAE)", "X-PUBLISHED-TTL:PT1H", "REFRESH-INTERVAL;VALUE=DURATION:PT1H"]
    maintenant = dt.datetime.now(dt.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    for e in evenements:
        controle = (e.get("type") or "").startswith("CO_")
        mod = module_de(e)
        cat = CONTROLE if controle else (nom_court(mod) if mod else lib.get(e["code"], e["code"]))
        nom = titre(e)
        uid = hashlib.sha1(f"{e['debut']}|{e['code']}|{e.get('groupe', '')}".encode()).hexdigest()
        desc = " · ".join(x for x in (e.get("type", "").replace("_", "/"), f"séance {e['seance']}" if e.get("seance") else "",
                                      e.get("intervenant", ""), e.get("description", "")) if x)
        lignes += ["BEGIN:VEVENT", f"UID:{uid}@carnet-cours", f"DTSTAMP:{maintenant}",
                   f"DTSTART:{_utc(e['debut'])}", f"DTEND:{_utc(e['fin'])}",
                   f"SUMMARY:{_txt(('CONTRÔLE · ' if controle else '') + nom)}",
                   f"CATEGORIES:{_txt(cat)}"]
        if e.get("salle"):
            lignes.append(f"LOCATION:{_txt(e['salle'].replace('_', ' '))}")
        if desc:
            lignes.append(f"DESCRIPTION:{_txt(desc)}")
        if controle:
            lignes += ["BEGIN:VALARM", "ACTION:DISPLAY", f"DESCRIPTION:{_txt('Contrôle : ' + nom)}", "TRIGGER:-P1D", "END:VALARM"]
        lignes.append("END:VEVENT")
    lignes.append("END:VCALENDAR")
    return "\r\n".join(_plier(l) for l in lignes) + "\r\n"


PS_CATEGORIES = r"""
$cats = Get-Content -Raw -Encoding UTF8 $env:CARNET_CATS | ConvertFrom-Json
$ol = New-Object -ComObject Outlook.Application
$liste = $ol.Session.Categories
$n = 0
foreach ($p in $cats.PSObject.Properties) {
  $c = $null
  foreach ($x in $liste) { if ($x.Name -eq $p.Name) { $c = $x } }
  if ($c) { $c.Color = [int]$p.Value } else { $liste.Add($p.Name, [int]$p.Value) | Out-Null }
  $n++
}
Write-Output $n
"""


def creer_categories(cats: dict[str, int], dossier) -> str:
    """Crée ou recolore les catégories dans Outlook classique (via COM ; Outlook doit être installé)."""
    if sys.platform != "win32":
        return "Disponible seulement sous Windows avec Outlook classique."
    f = dossier / "categories-outlook.json"
    f.write_text(json.dumps(cats, ensure_ascii=False), encoding="utf-8")
    try:
        r = subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command", PS_CATEGORIES],
                           env={**os.environ, "CARNET_CATS": str(f)}, capture_output=True, text=True, timeout=90,
                           creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    except subprocess.TimeoutExpired:
        return "Outlook n'a pas répondu : ouvre Outlook puis réessaie."
    if r.returncode != 0 or not r.stdout.strip().isdigit():
        return "Échec : Outlook classique est-il installé et ouvert ? " + (r.stderr.strip().splitlines() or [""])[-1][:160]
    return f"{r.stdout.strip()} catégories de couleur prêtes dans Outlook."
