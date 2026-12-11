import outlook

PROG = {"annees": [{"semestres": [{"debut": "2026-09-01", "fin": "2027-02-07", "ues": [
    {"nom": "Systèmes embarqués", "aurion": ["ESYSEMB"], "modules": [{"id": "5-9.0", "nom": "Programmation sur systèmes embarqués"}, {"id": "5-9.1", "nom": "Techniques"}]},
    {"nom": "Données", "modules": [{"id": "5-10.0", "nom": "Réseaux avancés (téléphonie, GSM, VoIP)", "aurion": ["RZOAV"]}]}]}]}],
    "libelles_aurion": {"TPA": "Temps personnel d'apprentissage"}}


def ev(code, typ="CM", **k):
    return {"debut": "2026-12-09T10:15", "fin": "2026-12-09T12:15", "code": code, "type": typ, "groupe": "G", "salle": "TPR", **k}


def test_categories():
    c = outlook.categories(PROG)
    assert c["Contrôle"] == 1 and 1 not in [v for k, v in c.items() if k != "Contrôle"]
    assert "Réseaux avancés" in c and c["Temps personnel d'apprentissage"] == outlook.GRIS


def test_ics():
    import serveur
    t = outlook.ics([ev("RZOAV"), ev("RZOAV", "CO_ECRIT", description="Long texte ; avec, des " + "é" * 60), ev("TPA", "TPA")],
                    serveur._titre_ev(PROG), serveur._module_de(PROG), PROG)
    lignes = t.split("\r\n")
    assert all(len(l.encode()) <= 75 for l in lignes)
    deplie = t.replace("\r\n ", "")
    assert "CATEGORIES:Réseaux avancés" in deplie
    assert "SUMMARY:CONTRÔLE · Réseaux avancés (téléphonie\\, GSM\\, VoIP)" in deplie
    assert deplie.count("CATEGORIES:Contrôle") == 1 and "\;" in deplie
    assert "CATEGORIES:Temps personnel d'apprentissage" in deplie
    assert deplie.count("BEGIN:VEVENT") == 3 and deplie.startswith("BEGIN:VCALENDAR") and deplie.endswith("END:VCALENDAR\r\n")


def test_module_par_ue():
    import serveur
    assert serveur._module_de(PROG)(ev("ESYSEMB")) == "Programmation sur systèmes embarqués"


def test_rendez_vous():
    import serveur
    vac = {"debut": "2026-12-21T08:00", "fin": "2026-12-27T17:45", "code": "VACANCES", "groupe": ""}
    r = outlook.rendez_vous([ev("RZOAV"), ev("RZOAV", "CO_ECRIT", debut="2026-12-10T13:30", fin="2026-12-10T14:30"), vac], serveur._titre_ev(PROG), serveur._module_de(PROG), PROG)
    assert r[0]["lieu"] == "TPR" and r[0]["cat"] == "Réseaux avancés" and not r[0]["rappel"]
    assert r[1]["cat"] == "Contrôle" and r[1]["rappel"] and r[1]["sujet"].startswith("CONTRÔLE")
    assert r[2]["journee"] and r[2]["debut"] == "2026-12-21T00:00" and r[2]["fin"] == "2026-12-28T00:00"
    assert len({x["uid"] for x in r}) == 3 and r[0]["sig"] == outlook.rendez_vous([ev("RZOAV")], serveur._titre_ev(PROG), serveur._module_de(PROG), PROG)[0]["sig"]
