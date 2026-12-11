"""Bout en bout : faux WebAurion local + serveur du carnet, sans réseau ni données réelles."""
import json
import threading
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest

CHAMPS_JS = '<input type="hidden" name="form:offsetFuseauNavigateur"><input type="hidden" name="form:largeurDivCenter">'
MENU = ("<form id=\"form\" action=\"{a}\"><input type=\"hidden\" name=\"javax.faces.ViewState\" value=\"v\">"
        "<a onclick=\"PrimeFaces.addSubmitParam('form',{{'form:sidebar':'form:sidebar','form:sidebar_menuid':'1_0'}}).submit('form');\">Mes notes de l'année</a>{x}"
        "<a onclick=\"PrimeFaces.addSubmitParam('form',{{'form:sidebar':'form:sidebar','form:sidebar_menuid':'5'}}).submit('form');\">Mon planning (apprenant)</a>"
        "<a>Déconnexion</a>{b}</form>")
TOUTES = "<a onclick=\"PrimeFaces.addSubmitParam('form',{'form:sidebar':'form:sidebar','form:sidebar_menuid':'1_1'}).submit('form');\">Toutes mes Notes</a>"


class FauxAurion(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def _html(self, s, cookie=True):
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Set-Cookie", "JSESSIONID=x; Path=/")
        self.end_headers()
        self.wfile.write(s.encode())

    def do_GET(self):
        if self.path.startswith("/faces/Login"):
            return self._html('<form action="/login"><input name="username"><input name="password"></form>')
        return self._html(MENU.format(a="/faces/Main.xhtml", x="", b=""))

    def do_POST(self):
        d = urllib.parse.parse_qs(self.rfile.read(int(self.headers["Content-Length"])).decode())
        if self.path == "/login":
            self.send_response(302)
            self.send_header("Location", "/" if d.get("password") == ["bon"] else "/faces/Login.xhtml")
            self.end_headers()
            return
        if "javax.faces.partial.ajax" in d:
            # comme le vrai WebAurion : erreur 500 si les champs remplis en JavaScript sont vides
            if not d.get("form:offsetFuseauNavigateur", [""])[0].lstrip("-").isdigit() or not d.get("form:largeurDivCenter"):
                self.send_response(500)
                self.end_headers()
                return
            evs = {"events": [{"title": "08:00  10:00  S1 - OTI 2 TD_TP CL_25_NED - B -  - D", "start": "2030-01-07T08:00:00+0000", "end": "2030-01-07T10:00:00+0000"}]}
            return self._html("<partial-response><![CDATA[" + json.dumps(evs) + "]]></partial-response>")
        m = d.get("form:sidebar_menuid", [""])[0]
        if m == "5":
            return self._html(MENU.format(a="/faces/Planning.xhtml", x="", b=CHAMPS_JS + '<div id="form:j_idt1" class="schedule"></div>'))
        return self._html(MENU.format(a="/faces/N.xhtml", x="", b='<table><thead><tr><th aria-label="Date"></th><th aria-label="Code"></th><th aria-label="Libellé"></th><th aria-label="Note"></th></tr></thead><tbody><tr data-ri="0"><td>10/12/2029</td><td>X</td><td>Contrôle</td><td>15,5</td></tr></tbody></table>'))


@pytest.fixture()
def carnet(tmp_path, monkeypatch):
    aurion = HTTPServer(("127.0.0.1", 0), FauxAurion)
    threading.Thread(target=aurion.serve_forever, daemon=True).start()
    monkeypatch.setenv("CARNET_CONF", str(tmp_path / "conf"))
    import importlib

    import serveur
    import synchro
    importlib.reload(serveur)
    monkeypatch.setattr(synchro, "DATA", tmp_path / "data")
    (tmp_path / "data").mkdir()
    (tmp_path / "data" / "programme.json").write_text('{"annees": []}')
    (tmp_path / "data" / "notes.json").write_text('{"notes": [{"code": "ANCIENNE", "note": 12, "module": "3-1.0"}]}')
    serveur.COFFRE.maj_reglages(webaurion=f"http://127.0.0.1:{aurion.server_port}")
    srv = serveur.ThreadingHTTPServer(("127.0.0.1", 0), serveur.Gestionnaire)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{srv.server_port}", serveur, tmp_path
    srv.shutdown()
    aurion.shutdown()


def post(base, chemin, corps, origine=None):
    h = {"Content-Type": "application/json", **({"Origin": origine} if origine else {})}
    req = urllib.request.Request(base + chemin, data=json.dumps(corps).encode(), headers=h)
    try:
        return json.load(urllib.request.urlopen(req, timeout=10))
    except urllib.error.HTTPError as e:
        return json.load(e)


def test_connexion_et_synchro(carnet):
    base, serveur, tmp = carnet
    assert post(base, "/api/identifiants", {"identifiant": "moi", "mot_de_passe": "faux"})["ok"] is False
    assert post(base, "/api/identifiants", {"identifiant": "moi", "mot_de_passe": "bon"})["ok"] is True
    import time
    for _ in range(50):  # la connexion déclenche une synchro en arrière-plan
        if (tmp / "data" / "notes.json").exists() and not serveur.SYNCHRO.etat["en_cours"]:
            break
        time.sleep(0.1)
    notes = json.loads((tmp / "data" / "notes.json").read_text())["notes"]
    assert [n["code"] for n in notes] == ["ANCIENNE", "X"]  # année précédente gardée
    assert notes[1]["note"] == 15.5 and notes[1]["date"] == "2029-12-10"
    pl = json.loads((tmp / "data" / "planning.json").read_text())["evenements"]
    assert pl[0]["code"] == "OTI"
    etat = json.load(urllib.request.urlopen(base + "/api/etat"))
    assert etat["webaurion"]["succes"] is True and etat["identifiant"] == "moi"
    assert "bon" not in json.dumps(etat)  # le mot de passe ne ressort jamais


def test_securite(carnet):
    base, _, _ = carnet
    assert post(base, "/api/synchroniser", {}, origine="https://site-malveillant.fr")["ok"] is False
    for chemin in ("/serveur.py", "/.git/config", "/data/perso.json", "/scripts/aurion.py"):
        with pytest.raises(urllib.error.HTTPError):
            urllib.request.urlopen(base + chemin)


def test_perso_sauvegarde(carnet):
    base, serveur, tmp = carnet
    assert post(base, "/api/perso", {"taches": [{"id": "1"}], "maj": "2026-01-01"})["ok"]
    assert json.load(urllib.request.urlopen(base + "/api/perso"))["taches"] == [{"id": "1"}]
    assert list((tmp / "conf" / "sauvegardes").glob("perso-*.json"))


def test_remplacement_ancienne_version(carnet):
    base, serveur, _ = carnet
    port = int(base.rsplit(":", 1)[1])
    assert serveur._remplacer_ancien(port) is False             # même version : on garde
    assert serveur._remplacer_ancien(port, version="99") is True  # version différente : arrêté
    assert not serveur._deja_lance(port)


def test_retour_microsoft_refuse(carnet):
    base, serveur, _ = carnet
    serveur.CONNEXIONS_MS["etat1"] = ("verif", "http://localhost:8000")
    r = urllib.request.urlopen(base + "/?state=etat1&error=access_denied&error_description=AADSTS53003%3A+blocked")
    assert r.url.endswith("/#reglages") or r.status == 200
    assert "bloque" in serveur.COFFRE.reglages()["ms_message"] and "etat1" not in serveur.CONNEXIONS_MS
