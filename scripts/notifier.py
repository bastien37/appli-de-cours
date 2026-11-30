"""Notifications : Windows (toast natif via PowerShell, sans module) et ntfy (téléphone)."""
from __future__ import annotations

import base64
import os
import subprocess
import sys
import urllib.request

# AppUserModelID de PowerShell : permet d'afficher un toast sans installer d'application
APP_ID = r"{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe"
SCRIPT = r"""
[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] > $null
$x = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02)
$t = $x.GetElementsByTagName('text')
$t.Item(0).AppendChild($x.CreateTextNode($env:CARNET_TITRE)) > $null
$t.Item(1).AppendChild($x.CreateTextNode($env:CARNET_TEXTE)) > $null
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($env:CARNET_APPID).Show([Windows.UI.Notifications.ToastNotification]::new($x))
"""


def windows(titre: str, texte: str) -> bool:
    if sys.platform != "win32":
        return False
    env = {**os.environ, "CARNET_TITRE": titre[:120], "CARNET_TEXTE": texte[:240], "CARNET_APPID": APP_ID}
    try:  # le texte passe par l'environnement : rien n'est interprété par PowerShell
        subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command", SCRIPT], env=env, timeout=20,
                       creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0), capture_output=True)
        return True
    except Exception:
        return False


def ntfy(url: str, titre: str, texte: str, lien: str = "") -> bool:
    if not url.startswith("https://"):
        return False
    # en-têtes HTTP en ASCII : titre encodé RFC 2047, que ntfy décode
    h = {"Title": "=?UTF-8?B?" + base64.b64encode(titre.encode()).decode() + "?=", "Tags": "mortar_board"}
    if lien:
        h["Click"] = lien
    try:
        urllib.request.urlopen(urllib.request.Request(url, data=texte.encode("utf-8"), headers=h), timeout=15)
        return True
    except Exception:
        return False


def envoyer(alertes: list[dict], reglages: dict):
    if not alertes:
        return
    if len(alertes) > 4:  # pas de rafale : un résumé
        titre = f"Carnet de cours : {len(alertes)} nouveautés"
        texte = " · ".join(a["titre"] for a in alertes[:4]) + "…"
        lots = [(titre, texte)]
    else:
        lots = [(a["titre"], a["texte"]) for a in alertes]
    for titre, texte in lots:
        if reglages.get("notif_windows", True):
            windows(titre, texte)
        if reglages.get("ntfy"):
            ntfy(reglages["ntfy"], titre, texte)
