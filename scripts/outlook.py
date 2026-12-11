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


# ---------- écriture directe dans Outlook classique (COM) ----------
# Les calendriers Internet abonnés perdent catégories (donc couleurs) et parfois le lieu : on écrit les
# rendez-vous nous-mêmes dans un calendrier « Carnet de cours », mis à jour séance par séance.
PS_POUSSER = r"""
$d = Get-Content -Raw -Encoding UTF8 $env:CARNET_JSON | ConvertFrom-Json
$ol = New-Object -ComObject Outlook.Application
$cal = $ol.GetNamespace("MAPI").GetDefaultFolder(9)
$f = $null; foreach ($x in $cal.Folders) { if ($x.Name -eq "Carnet de cours") { $f = $x } }
if (-not $f) { $f = $cal.Folders.Add("Carnet de cours", 9) }
$liste = $ol.Session.Categories
foreach ($p in $d.categories.PSObject.Properties) {
  $c = $null; foreach ($x in $liste) { if ($x.Name -eq $p.Name) { $c = $x } }
  if ($c) { $c.Color = [int]$p.Value } else { $liste.Add($p.Name, [int]$p.Value) | Out-Null }
}
$fr = [Globalization.CultureInfo]::InvariantCulture
$existants = @{}
foreach ($it in @($f.Items)) { $u = $it.UserProperties.Find("CarnetUID"); if ($u) { $existants[$u.Value] = $it } else { $it.Delete() } }
$ajout = 0; $maj = 0; $suppr = 0
foreach ($e in $d.evenements) {
  $a = $existants[$e.uid]
  if ($a) { $existants.Remove($e.uid); if ($a.UserProperties.Find("CarnetSig").Value -eq $e.sig) { continue }; $maj++ }
  else { $a = $f.Items.Add(1); $a.UserProperties.Add("CarnetUID", 1).Value = $e.uid; $a.UserProperties.Add("CarnetSig", 1) | Out-Null; $ajout++ }
  $a.Subject = $e.sujet; $a.Location = $e.lieu; $a.Body = $e.desc; $a.Categories = $e.cat
  $a.AllDayEvent = [bool]$e.journee
  $a.Start = [datetime]::ParseExact($e.debut, "yyyy-MM-dd'T'HH:mm", $fr)
  $a.End = [datetime]::ParseExact($e.fin, "yyyy-MM-dd'T'HH:mm", $fr)
  $a.ReminderSet = [bool]$e.rappel; if ($e.rappel) { $a.ReminderMinutesBeforeStart = 1440 }
  $a.BusyStatus = 2
  $a.UserProperties.Find("CarnetSig").Value = $e.sig
  $a.Save()
}
foreach ($a in $existants.Values) { $a.Delete(); $suppr++ }
Write-Output "$ajout $maj $suppr"
"""


def rendez_vous(evenements: list[dict], titre, module_de, prog: dict) -> list[dict]:
    lib, sortie = prog.get("libelles_aurion", {}), []
    for e in evenements:
        controle = (e.get("type") or "").startswith("CO_")
        mod = module_de(e)
        journee = e["debut"][:10] != e["fin"][:10]
        fin = e["fin"]
        if journee:  # journée entière : Outlook veut minuit → minuit du lendemain
            fin = (dt.date.fromisoformat(e["fin"][:10]) + dt.timedelta(days=1)).isoformat() + "T00:00"
        r = {"uid": hashlib.sha1(f"{e['debut']}|{e['code']}|{e.get('groupe', '')}".encode()).hexdigest(),
             "sujet": ("CONTRÔLE · " if controle else "") + titre(e),
             "lieu": (e.get("salle") or "").replace("_", " "),
             "cat": CONTROLE if controle else (nom_court(mod) if mod else lib.get(e["code"], e["code"])),
             "desc": " · ".join(x for x in (e.get("type", "").replace("_", "/"), f"séance {e['seance']}" if e.get("seance") else "",
                                            e.get("intervenant", ""), e.get("description", "")) if x),
             "debut": e["debut"][:10] + "T00:00" if journee else e["debut"], "fin": fin, "journee": journee, "rappel": controle}
        r["sig"] = hashlib.sha1(json.dumps(r, sort_keys=True).encode()).hexdigest()[:16]
        sortie.append(r)
    return sortie


def pousser(evenements: list[dict], titre, module_de, prog: dict, dossier) -> str:
    if sys.platform != "win32":
        return "Disponible seulement sous Windows avec Outlook classique."
    f = dossier / "outlook-envoi.json"
    f.write_text(json.dumps({"categories": categories(prog), "evenements": rendez_vous(evenements, titre, module_de, prog)},
                            ensure_ascii=False), encoding="utf-8")
    try:
        r = subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command", PS_POUSSER],
                           env={**os.environ, "CARNET_JSON": str(f)}, capture_output=True, text=True, timeout=600,
                           creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    except subprocess.TimeoutExpired:
        return "Outlook n'a pas répondu à temps : ouvre Outlook puis réessaie."
    nums = r.stdout.strip().split()
    if r.returncode != 0 or len(nums) != 3:
        return "Échec : Outlook classique est-il installé ? " + (r.stderr.strip().splitlines() or [""])[-1][:200]
    a, m, s = nums
    return f"Outlook à jour : {a} ajoutés, {m} modifiés, {s} supprimés (calendrier « Carnet de cours »)."


# ---------- doublons dans le calendrier principal ----------
PS_DOUBLONS = r"""
$ol = New-Object -ComObject Outlook.Application
$cal = $ol.GetNamespace("MAPI").GetDefaultFolder(9)
$depuis = [datetime]::ParseExact($env:CARNET_DEPUIS, "yyyy-MM-dd'T'HH:mm", [Globalization.CultureInfo]::InvariantCulture)
$groupes = @{}
foreach ($it in @($cal.Items)) {
  if ($it.Class -ne 26 -or $it.IsRecurring -or $it.Start -lt $depuis) { continue }
  $cle = ($it.Subject -replace '\s+', ' ').Trim().ToLower() + '|' + $it.Start.ToString("s") + '|' + $it.End.ToString("s")
  if (-not $groupes.ContainsKey($cle)) { $groupes[$cle] = New-Object System.Collections.ArrayList }
  [void]$groupes[$cle].Add($it)
}
$doublons = 0; $exemples = @()
foreach ($g in $groupes.Values) {
  if ($g.Count -lt 2) { continue }
  # on garde le plus complet : catégorie, puis lieu, puis le plus ancien
  $tri = $g | Sort-Object @{e={[int][bool]$_.Categories}; Descending=$true}, @{e={[int][bool]$_.Location}; Descending=$true}, @{e={$_.CreationTime}}
  $a_suppr = $tri | Select-Object -Skip 1
  $doublons += @($a_suppr).Count
  if ($exemples.Count -lt 5) { $exemples += ($tri[0].Subject + " — " + $tri[0].Start.ToString("dd/MM HH:mm") + " (x" + $g.Count + ")") }
  if ($env:CARNET_MODE -eq "supprimer") { foreach ($x in $a_suppr) { $x.Delete() } }
}
@{ doublons = $doublons; exemples = $exemples } | ConvertTo-Json -Compress
"""


def doublons(supprimer: bool, depuis: str) -> dict:
    """Cherche (ou supprime) les rendez-vous à venir identiques — même titre, début et fin — du calendrier principal.
    Supprimés = déplacés dans « Éléments supprimés », donc récupérables."""
    if sys.platform != "win32":
        return {"ok": False, "message": "Disponible seulement sous Windows avec Outlook classique."}
    try:
        r = subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command", PS_DOUBLONS],
                           env={**os.environ, "CARNET_MODE": "supprimer" if supprimer else "compter", "CARNET_DEPUIS": depuis},
                           capture_output=True, text=True, timeout=600, encoding="utf-8", errors="replace",
                           creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        d = json.loads(r.stdout.strip().splitlines()[-1])
    except subprocess.TimeoutExpired:
        return {"ok": False, "message": "Outlook n'a pas répondu à temps : ouvre Outlook puis réessaie."}
    except (json.JSONDecodeError, IndexError):
        return {"ok": False, "message": "Échec : Outlook classique est-il installé et ouvert ? " + (r.stderr.strip().splitlines() or [""])[-1][:200]}
    ex = d.get("exemples") or []
    return {"ok": True, "doublons": d.get("doublons", 0), "exemples": [ex] if isinstance(ex, str) else ex}
