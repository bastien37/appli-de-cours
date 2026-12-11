import doublons as regle


def ev(i, sujet="Réseaux avancés", debut="2026-12-14T10:15:00.0000000", cats=(), lieu="", cree="2026-12-10", type_="singleInstance"):
    return {"id": i, "subject": sujet, "start": {"dateTime": debut}, "end": {"dateTime": debut[:11] + "12:15:00.0000000"},
            "categories": list(cats), "location": {"displayName": lieu}, "createdDateTime": cree, "type": type_}


def test_doublons():
    evs = [ev("a", cree="2026-12-01"), ev("b", lieu="TPR"), ev("c", sujet="  réseaux   avancés", cats=["Réseaux avancés"]),
           ev("d", debut="2026-12-15T10:15:00.0000000"), ev("e", type_="occurrence"), ev("f", type_="occurrence")]
    (g,) = regle.doublons(evs)
    assert [e["id"] for e in g] == ["c", "a", "b"]  # lieu le plus court gardé ; à égalité catégorie, puis le plus ancien


def test_titre_prefixe():
    evs = [ev("a", sujet="Réseaux avancés"), ev("b", sujet="Réseaux avancés (téléphonie, GSM, VoIP)", lieu="TPR"),
           ev("c", sujet="Sport"), ev("d", sujet="Réseaux"), ev("e", sujet="Réseaux avancés", debut="2026-12-15T10:15:00.0000000")]
    (g,) = regle.doublons(evs)
    assert [e["id"] for e in g][-1] == "b" and {e["id"] for e in g} == {"a", "b", "d"}  # « TPR » est le lieu le plus long  # même créneau, chaque titre commence par « réseaux »


def test_lieu_le_plus_long_supprime():
    (g,) = regle.doublons([ev("x", lieu="SMO2 - Bâtiment Saint-Exupéry"), ev("y", lieu="SMO2")])
    assert g[0]["id"] == "y" and g[1]["id"] == "x"


def test_sans_couleur():
    import outlook
    evs = [ev("cours", cats=[]), ev("couleur", cats=["Réseaux avancés"]), ev("perso", debut="2026-12-14T19:00:00.0000000")]
    cibles, ex = outlook.choix_sans_couleur({("2026-12-14T10:15", "2026-12-14T12:15")})(evs)
    assert [e["id"] for e in cibles] == ["cours"] and ex == ["Réseaux avancés — 14/12 10:15"]


def test_gris_double_colore():
    import outlook
    evs = [ev("gris", sujet="Electronique sur systèmes embarqués", debut="2026-12-15T13:30:00"),
           ev("colore", sujet="Systèmes embarqués", lieu="SMO2", cats=["Programmation sur systèmes embarqués"], debut="2026-12-15T13:30:00"),
           ev("perso", sujet="Dentiste", debut="2026-12-16T09:00:00")]
    cibles, _ = outlook.choix_sans_couleur(set())(evs)
    assert [e["id"] for e in cibles] == ["gris"]
