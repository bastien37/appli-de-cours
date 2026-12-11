import graph


def ev(i, sujet="Réseaux avancés", debut="2026-12-14T10:15:00.0000000", cats=(), lieu="", cree="2026-12-10", type_="singleInstance"):
    return {"id": i, "subject": sujet, "start": {"dateTime": debut}, "end": {"dateTime": debut[:11] + "12:15:00.0000000"},
            "categories": list(cats), "location": {"displayName": lieu}, "createdDateTime": cree, "type": type_}


def test_doublons():
    evs = [ev("a", cree="2026-12-01"), ev("b", lieu="TPR"), ev("c", sujet="  réseaux   avancés", cats=["Réseaux avancés"]),
           ev("d", debut="2026-12-15T10:15:00.0000000"), ev("e", type_="occurrence"), ev("f", type_="occurrence")]
    (g,) = graph.doublons(evs)
    assert [e["id"] for e in g] == ["c", "b", "a"]  # catégorie, puis lieu, puis le plus ancien


def test_titre_prefixe():
    evs = [ev("a", sujet="Réseaux avancés"), ev("b", sujet="Réseaux avancés (téléphonie, GSM, VoIP)", lieu="TPR"),
           ev("c", sujet="Sport"), ev("d", sujet="Réseaux"), ev("e", sujet="Réseaux avancés", debut="2026-12-15T10:15:00.0000000")]
    (g,) = graph.doublons(evs)
    assert [e["id"] for e in g][0] == "b" and {e["id"] for e in g} == {"a", "b", "d"}  # même créneau, chaque titre commence par « réseaux »


def test_lien_connexion_pkce():
    import base64, hashlib, urllib.parse
    lien, etat, verif = graph.lien_connexion("http://localhost:8000")
    q = dict(urllib.parse.parse_qsl(urllib.parse.urlparse(lien).query))
    assert q["state"] == etat and q["redirect_uri"] == "http://localhost:8000" and q["code_challenge_method"] == "S256"
    assert q["code_challenge"] == base64.urlsafe_b64encode(hashlib.sha256(verif.encode()).digest()).rstrip(b"=").decode()


def test_explication_acces_conditionnel():
    assert "bloque" in graph._explication({"error_description": "AADSTS53003: Access has been blocked by Conditional Access policies."})
