import base64
import hashlib

import pytest

import moodle as mdl


def test_retour_lancement():
    racine, p = "https://moodle.exemple.fr", "abc123"
    sig = hashlib.md5((racine + p).encode()).hexdigest()
    url = "moodlemobile://token=" + base64.b64encode(f"{sig}:::0123456789abcdef0123456789abcdef:::prive".encode()).decode()
    assert mdl.lire_retour_lancement(url, racine, p) == "0123456789abcdef0123456789abcdef"
    with pytest.raises(mdl.MoodleErreur, match="Signature"):
        mdl.lire_retour_lancement(url, racine, "autre")


def test_lien_lancement():
    u = mdl.lien_lancement("https://m.fr/", "p1")
    assert u.startswith("https://m.fr/admin/tool/mobile/launch.php?") and "passport=p1" in u and "urlscheme=moodlemobile" in u


def test_ical():
    t = ("BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:1@m\r\nSUMMARY:TP 3 est à remettre\r\nCATEGORIES:Outils de trait\r\n ement d'images\r\n"
         "DTSTART:20261210T225900Z\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n")
    (e,) = mdl.analyser_ical(t)
    assert e["titre"] == "TP 3" and e["cours"] == "Outils de traitement d'images" and e["date"].startswith("2026-12-1")


def test_aplatir():
    d = {}
    mdl._aplatir(d, "options", [{"name": "x", "value": 1}])
    assert d == {"options[0][name]": "x", "options[0][value]": 1}
