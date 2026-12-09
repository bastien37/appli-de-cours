"""Connexion au portail captif du Wi-Fi de l'école (controller.access.network, portail 103)."""
from __future__ import annotations

import http.cookiejar
import json
import re
import urllib.parse
import urllib.request

PORTAIL = "https://controller.access.network"
NUMERO = "103"
TEST = "http://www.msftconnecttest.com/connecttest.txt"  # la page que Windows utilise lui-même
UA = "Mozilla/5.0 (carnet-cours; usage personnel)"


class WifiErreur(Exception):
    pass


def etat(test: str = TEST, timeout: int = 6) -> str:
    """« internet », « portail » (Wi-Fi de l'école pas encore connecté) ou « hors ligne »."""
    try:
        with urllib.request.urlopen(urllib.request.Request(test, headers={"User-Agent": UA}), timeout=timeout) as r:
            corps = r.read(200).decode("utf-8", "replace")
            if "access.network" in r.geturl():
                return "portail"
            return "internet" if "Microsoft Connect Test" in corps else "portail"
    except Exception:
        return "hors ligne"


journal: list[str] = []  # dernières réponses du portail (sans le mot de passe), pour le diagnostic


def connecter(login: str, mot_de_passe: str, portail: str = PORTAIL, numero: str = NUMERO, timeout: int = 15) -> str:
    journal.clear()
    jar = http.cookiejar.CookieJar()
    web = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
    h = {"User-Agent": UA}
    try:
        web.open(urllib.request.Request(f"{portail}/{numero}/portal/", headers=h), timeout=timeout).read()
        api = {**h, "Content-Type": "application/x-www-form-urlencoded", "X-Requested-With": "XMLHttpRequest",
               "Origin": portail, "Referer": f"{portail}/{numero}/portal/"}
        # la page du portail appelle « init » avant tout : c'est là qu'il reconnaît l'appareil (IP, MAC)
        init = web.open(urllib.request.Request(f"{portail}/portal_api.php", data=b"action=init&free_urls=", headers=api), timeout=timeout)
        journal.append("init → " + init.read(300).decode("utf-8", "replace").replace("\n", " "))
        corps = urllib.parse.urlencode({"action": "authenticate", "login": login, "password": mot_de_passe,
                                        "policy_accept": "true", "from_ajax": "true", "wispr_mode": "false"}).encode()
        with web.open(urllib.request.Request(f"{portail}/portal_api.php", data=corps, headers=api), timeout=timeout) as r:
            brut = r.read().decode("utf-8", "replace")
        journal.append("authenticate → " + brut[:400])
        rep = json.loads(brut or "{}")
    except json.JSONDecodeError:
        raise WifiErreur("Réponse du portail Wi-Fi illisible : le portail a peut-être changé.")
    except Exception as e:
        journal.append(f"erreur {e!r}"[:300])
        raise WifiErreur(f"Portail Wi-Fi injoignable ({e.__class__.__name__}) : es-tu bien sur le Wi-Fi de l'école ?")
    if rep.get("type") == "CONNECT" and rep.get("step") == "FEEDBACK":
        return "Connecté au Wi-Fi de l'école."
    msg = (rep.get("error") or {}).get("message") if isinstance(rep.get("error"), dict) else rep.get("error")
    raise WifiErreur("Connexion Wi-Fi refusée" + (f" : {re.sub('<[^>]+>', '', str(msg))[:150]}" if msg else " : identifiant ou mot de passe incorrect ?"))
