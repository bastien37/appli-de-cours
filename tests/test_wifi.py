"""Portail captif factice : même format de requête et de réponse que le vrai (capture du 08/12/2026)."""
import json
import threading
import urllib.parse
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest

import wifi

RECU = {}


class Portail(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_GET(self):
        self.send_response(200)
        self.send_header("Set-Cookie", "PHPSESSID=abc; path=/")
        self.end_headers()
        self.wfile.write(b"portail" if self.path.startswith("/103/") else b"Microsoft Connect Test")

    def do_POST(self):
        d = urllib.parse.parse_qs(self.rfile.read(int(self.headers["Content-Length"])).decode())
        if d.get("action") == ["init"]:
            self.send_response(200)
            self.end_headers()
            self.wfile.write(b'{"step":"LOGIN"}')
            return
        RECU.update(d, cookie=self.headers.get("Cookie"))
        ok = d.get("password") == ["bon"]
        rep = {"step": "FEEDBACK", "type": "CONNECT", "user": {"login": {"value": d["login"][0]}}} if ok else {"error": {"message": "<b>Mot de passe invalide</b>"}}
        self.send_response(200)
        self.end_headers()
        self.wfile.write(json.dumps(rep).encode())


@pytest.fixture()
def portail():
    s = HTTPServer(("127.0.0.1", 0), Portail)
    threading.Thread(target=s.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{s.server_port}"
    s.shutdown()


def test_connexion(portail):
    assert wifi.connecter("moi@ecole-air.fr", "bon", portail) == "Connecté au Wi-Fi de l'école."
    assert RECU["action"] == ["authenticate"] and RECU["policy_accept"] == ["true"] and "PHPSESSID=abc" in RECU["cookie"]
    assert "bon" not in " ".join(wifi.journal) and "authenticate" in " ".join(wifi.journal)
    with pytest.raises(wifi.WifiErreur, match="Mot de passe invalide"):
        wifi.connecter("moi@ecole-air.fr", "faux", portail)


def test_etat(portail):
    assert wifi.etat(portail + "/connecttest.txt") == "internet"
    assert wifi.etat(portail + "/103/portal/") == "portail"
    assert wifi.etat("http://127.0.0.1:9/") == "hors ligne"
