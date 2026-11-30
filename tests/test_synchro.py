import datetime as dt

import synchro as sy


def ev(jours, code="OTI", salle="SMO1", type_="CM"):
    d = (dt.datetime.now() + dt.timedelta(days=jours)).replace(hour=8, minute=0, second=0, microsecond=0)
    return {"debut": d.isoformat(timespec="minutes"), "fin": d.isoformat(timespec="minutes"), "code": code,
            "groupe": "G", "salle": salle, "type": type_}


def test_fusion_garde_historique():
    ancien = [ev(-10), ev(-1, "RZOAV"), ev(3)]
    neufs = [ev(-1, "RZOAV"), ev(4), ev(4)]
    tout = sy.fusion_planning(ancien, neufs)
    assert [e["code"] for e in tout] == ["OTI", "RZOAV", "OTI"]
    assert tout[-1]["debut"] == ev(4)["debut"]


def test_diff_planning():
    titre = lambda e: e["code"]  # noqa: E731
    a = [ev(2), ev(3, "RZOAV"), ev(5, "DATM")]
    n = [ev(2, salle="SMO7"), ev(5, "DATM"), ev(6, "INIT", type_="CO_ECRIT")]
    al = {x["titre"] for x in sy.diff_planning(a, n, titre)}
    assert al == {"Nouveau contrôle : INIT", "Créneau retiré : RZOAV", "Changement de salle : OTI"}
    assert sy.diff_planning([], n, titre) == []  # première synchro : silence


def test_notes():
    prog = {"annees": [{"semestres": [{"ues": [{"modules": [{"id": "5-1.0", "notes_aurion": ["A"]}]}]}]}]}
    notes = [{"code": "A", "note": 12.0}, {"code": "B", "note": 15.0}, {"code": "C", "note": 9.0}]
    assert sy.rattacher_notes(notes, prog, [{"code": "C", "module": "5-2.0"}]) == 1
    assert [n["module"] for n in notes] == ["5-1.0", None, "5-2.0"]
    al = sy.diff_notes([{"code": "A", "note": 11.0}, {"code": "C", "note": 9.0}], notes)
    assert [x["titre"].split(" :")[0] for x in al] == ["Note modifiée", "Nouvelle note"]
    assert sy.diff_notes([], notes) == []


def test_diff_moodle():
    a = {"cours": [{"id": 1, "nom": "OTI", "fichiers": [{"fileurl": "u1", "nom": "a.pdf"}]}], "echeances": [{"id": "e1"}]}
    n = {"cours": [{"id": 1, "nom": "OTI", "fichiers": [{"fileurl": "u1", "nom": "a.pdf"}, {"fileurl": "u2", "nom": "b.pdf"}]}],
         "echeances": [{"id": "e1"}, {"id": "e2", "titre": "TP", "date": "2026-12-10T23:59", "cours": "OTI"}]}
    al = sy.diff_moodle(a, n)
    assert len(al) == 2 and "b.pdf" in al[0]["texte"] and al[1]["titre"] == "À rendre : TP"
