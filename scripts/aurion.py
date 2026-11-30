"""Client minimal pour WebAurion (Aurion / PrimeFaces) : connexion, planning, notes.

Uniquement la bibliothèque standard. Les identifiants ne sont jamais écrits par ce module.
"""
from __future__ import annotations

import datetime as dt
import html
import http.cookiejar
import json
import re
import urllib.parse
import urllib.request
from html.parser import HTMLParser

UA = "Mozilla/5.0 (carnet-cours; usage personnel)"


class AurionErreur(Exception):
    pass


class _Formulaires(HTMLParser):
    """Récupère les champs du formulaire `form` et les liens du menu latéral."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.forms: dict[str, dict] = {}
        self._form = None
        self.menu: list[tuple[str, str]] = []
        self._lien = None
        self._texte: list[str] = []

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == "form" and a.get("id"):
            self._form = a["id"]
            self.forms[self._form] = {"action": a.get("action", ""), "champs": {}}
        elif tag == "input" and self._form and a.get("name") and a.get("type") not in ("submit", "button", "image"):
            if a.get("type") in ("checkbox", "radio") and "checked" not in a:
                return
            self.forms[self._form]["champs"][a["name"]] = a.get("value", "")
        elif tag == "a" and "sidebar_menuid" in (a.get("onclick") or ""):
            m = re.search(r"sidebar_menuid'\s*:\s*'([^']+)'", a["onclick"])
            self._lien = m.group(1) if m else None
            self._texte = []

    def handle_data(self, data):
        if self._lien is not None:
            self._texte.append(data)

    def handle_endtag(self, tag):
        if tag == "form":
            self._form = None
        elif tag == "a" and self._lien is not None:
            self.menu.append(("".join(self._texte).strip(), self._lien))
            self._lien = None


class _TableNotes(HTMLParser):
    """Lit le tableau PrimeFaces des notes (en-têtes via aria-label, lignes via data-ri)."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.entetes: list[str] = []
        self.lignes: list[list[str]] = []
        self._ligne = None
        self._cellule = None

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == "th" and a.get("aria-label"):
            self.entetes.append(a["aria-label"].strip())
        elif tag == "tr" and "data-ri" in a:
            self._ligne = []
        elif tag == "td" and self._ligne is not None:
            self._cellule = []

    def handle_data(self, data):
        if self._cellule is not None:
            self._cellule.append(data)

    def handle_endtag(self, tag):
        if tag == "td" and self._cellule is not None:
            self._ligne.append(" ".join("".join(self._cellule).split()))
            self._cellule = None
        elif tag == "tr" and self._ligne is not None:
            self.lignes.append(self._ligne)
            self._ligne = None


class Aurion:
    def __init__(self, base: str = "https://webaurion.ecole-air.fr", timeout: int = 30):
        self.base = base.rstrip("/")
        self.timeout = timeout
        self.cookies = http.cookiejar.CookieJar()
        self.http = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.cookies))
        self.page = ""      # HTML de la dernière page complète
        self.url = ""

    # ---------- HTTP ----------
    def _req(self, chemin: str, donnees: dict | None = None, entetes: dict | None = None) -> tuple[str, str]:
        url = chemin if chemin.startswith("http") else self.base + chemin
        corps = urllib.parse.urlencode(donnees).encode() if donnees is not None else None
        h = {"User-Agent": UA, **(entetes or {})}
        if corps is not None:
            h.setdefault("Content-Type", "application/x-www-form-urlencoded; charset=UTF-8")
        with self.http.open(urllib.request.Request(url, data=corps, headers=h), timeout=self.timeout) as r:
            return r.geturl(), r.read().decode("utf-8", "replace")

    def _charger(self, chemin: str, donnees: dict | None = None) -> str:
        self.url, self.page = self._req(chemin, donnees)
        return self.page

    def _formulaire(self) -> tuple[str, dict, list]:
        p = _Formulaires()
        p.feed(self.page)
        f = p.forms.get("form")
        if not f:
            raise AurionErreur("Formulaire principal introuvable : la page WebAurion a peut-être changé.")
        return f["action"] or urllib.parse.urlparse(self.url).path, dict(f["champs"]), p.menu

    def _menu(self, libelle: str) -> bool:
        action, champs, menu = self._formulaire()
        cible = next((mid for txt, mid in menu if txt.lower() == libelle.lower()), None)
        if cible is None:
            return False
        champs.update({"form:sidebar": "form:sidebar", "form:sidebar_menuid": cible})
        self._charger(action, champs)
        return True

    # ---------- connexion ----------
    def connexion(self, identifiant: str, mot_de_passe: str) -> None:
        self._charger("/faces/Login.xhtml")
        self._charger("/login", {"username": identifiant, "password": mot_de_passe})
        if "Login.xhtml" in self.url or 'name="password"' in self.page or "Déconnexion" not in self.page:
            raise AurionErreur("Connexion refusée : identifiant ou mot de passe incorrect.")

    # ---------- planning ----------
    def planning(self, debut: dt.date, fin: dt.date) -> list[dict]:
        if not self._menu("Mon planning (apprenant)"):
            raise AurionErreur("Lien « Mon planning » introuvable dans le menu.")
        m = re.search(r'id="([^"]+)"\s+class="schedule"', self.page)
        if not m:
            raise AurionErreur("Calendrier introuvable sur la page du planning.")
        sid = m.group(1)
        action, champs, _ = self._formulaire()
        # Champs que la page remplit en JavaScript ; vides, le serveur de l'école répond une erreur 500.
        decalage = -int(dt.datetime.now().astimezone().utcoffset().total_seconds() * 1000)
        for nom in list(champs):
            if nom.endswith("offsetFuseauNavigateur") and not champs[nom]:
                champs[nom] = str(decalage)
            elif nom.endswith("largeurDivCenter") and not champs[nom]:
                champs[nom] = "1200"
        a = int(dt.datetime(debut.year, debut.month, debut.day, tzinfo=dt.timezone.utc).timestamp() * 1000)
        b = int(dt.datetime(fin.year, fin.month, fin.day, tzinfo=dt.timezone.utc).timestamp() * 1000)
        champs.update({"javax.faces.partial.ajax": "true", "javax.faces.source": sid,
                       "javax.faces.partial.execute": sid, "javax.faces.partial.render": sid,
                       sid: sid, sid + "_start": str(a), sid + "_end": str(b)})
        _, xml = self._req(action, champs, {"Faces-Request": "partial/ajax", "X-Requested-With": "XMLHttpRequest"})
        if "<error>" in xml and "ViewExpired" in xml:
            raise AurionErreur("Session WebAurion expirée pendant la synchro : elle sera relancée au prochain essai.")
        m = re.search(r'\{"events"\s*:\s*\[.*?\]\s*\}', html.unescape(xml), re.S)
        if not m:
            raise AurionErreur("Réponse du planning illisible.")
        return [analyser_evenement(e) for e in json.loads(m.group(0))["events"]]

    # ---------- notes ----------
    def notes(self) -> tuple[list[dict], bool]:
        """Renvoie (notes, complet). « Toutes mes Notes » n'apparaît dans le menu qu'après une action
        JavaScript : à défaut, on lit « Mes notes de l'année » (complet=False, à fusionner avec l'existant)."""
        complet = self._menu("Toutes mes Notes")
        if not complet:
            if not self._menu("Mes notes de l'année"):
                raise AurionErreur("Menu des notes introuvable : la page WebAurion a peut-être changé.")
            complet = self._menu("Toutes mes Notes")  # au cas où le sous-menu s'est déplié
        t = _TableNotes()
        t.feed(self.page)
        col = {h.lower(): i for i, h in enumerate(t.entetes)}
        def val(ligne, nom):
            i = col.get(nom)
            return ligne[i] if i is not None and i < len(ligne) else ""
        sortie = []
        for l in t.lignes:
            if len(l) < 3:
                continue
            brut = val(l, "note").replace(",", ".")
            try:
                note = float(brut)
            except ValueError:
                note = None
            j, mo, an = (val(l, "date").split("/") + ["", "", ""])[:3]
            sortie.append({"code": val(l, "code"), "libelle": val(l, "libellé"), "note": note,
                           "date": f"{an}-{mo}-{j}" if an else "", "absence": val(l, "motif d'absence"),
                           "appreciation": val(l, "appréciation")})
        return sortie, complet


TYPES = ("CM", "TD_TP", "CO_ECRIT", "CO_ORAL", "CONF", "MILT", "STAGE")


def analyser_evenement(e: dict) -> dict:
    """Découpe le titre Aurion « 08:00 10:00 SALLE - CODE n TYPE GROUPE - PROF - DESC - statut »."""
    titre = " " + re.sub(r"^\d\d:\d\d\s+\d\d:\d\d\s?", "", " ".join(e.get("title", "").split()))
    p = titre.split(" - ")
    tete = (p[1] if len(p) > 1 else "").split()
    code = tete[0] if tete else ""
    reste = tete[1:]
    seance = int(reste[0]) if reste and reste[0].isdigit() else None
    if seance is not None:
        reste = reste[1:]
    typ = next((x for x in reste if x in TYPES), "")
    groupe = next((x for x in reste if re.match(r"^C[LM]_\d", x)), "")
    qui = (p[2] if len(p) > 2 else "").strip()
    desc = " - ".join(p[3:-1]).strip()
    if qui.startswith("-"):          # pas d'intervenant : le texte suivant est une description
        desc, qui = qui.lstrip("- ").strip(), ""
    if qui == "-":
        qui = ""
    return {"debut": e["start"][:16], "fin": e["end"][:16], "salle": p[0].strip(), "code": code or "?",
            "seance": seance, "type": typ, "groupe": groupe, "intervenant": qui, "description": desc}
