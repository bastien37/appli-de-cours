"""Décodage des pages WebAurion à partir d'extraits synthétiques (aucune donnée réelle)."""
import pytest

from aurion import Aurion, AurionErreur, _Formulaires, _TableNotes, analyser_evenement

EV = {"start": "2026-12-07T08:00:00+0000", "end": "2026-12-07T10:00:00+0000"}


@pytest.mark.parametrize("titre,attendu", [
    ("08:00  10:00  SMO1 - OTI 2 TD_TP CL_25_NED - BARTHEYE -  - Définitive",
     {"salle": "SMO1", "code": "OTI", "seance": 2, "type": "TD_TP", "groupe": "CL_25_NED", "intervenant": "BARTHEYE"}),
    ("08:00  17:45   - M21  MILT CM_25_SI -  - M2.1 TIR - Définitive",
     {"salle": "", "code": "M21", "type": "MILT", "intervenant": "", "description": "M2.1 TIR"}),
    ("08:00  10:00   - TPA  TPA CL_25 -  -  - Définitive", {"code": "TPA", "intervenant": "", "seance": None}),
    ("08:00  18:00  BLERIOT - PROJPLUR  TD_TP CL_25 - FABRE - Visite - Définitive",
     {"code": "PROJPLUR", "intervenant": "FABRE", "description": "Visite"}),
    ("13:30  14:30  SMO7 - TSNTN 16 CO_ECRIT CL_25_NED - SANTORI -  - Définitive", {"type": "CO_ECRIT", "seance": 16}),
])
def test_evenement(titre, attendu):
    e = analyser_evenement({**EV, "title": titre})
    assert e["debut"] == "2026-12-07T08:00"
    for k, v in attendu.items():
        assert e[k] == v, k


def test_table_notes():
    t = _TableNotes()
    t.feed('<table><thead><tr><th aria-label="Date"></th><th aria-label="Code"></th><th aria-label="Libellé"></th>'
           '<th aria-label="Note"></th></tr></thead><tbody><tr data-ri="0"><td>16/08/2025</td><td>X_1</td>'
           '<td>Contrôle  test</td><td>14.50</td></tr></tbody></table>')
    assert t.entetes == ["Date", "Code", "Libellé", "Note"]
    assert t.lignes == [["16/08/2025", "X_1", "Contrôle test", "14.50"]]


def test_menu_et_formulaire():
    f = _Formulaires()
    f.feed('<form id="form" action="/faces/A.xhtml"><input type="hidden" name="javax.faces.ViewState" value="v">'
           '<input type="checkbox" name="pas_coche"><input type="submit" name="btn">'
           "<a onclick=\"PrimeFaces.addSubmitParam('form',{'form:sidebar':'form:sidebar','form:sidebar_menuid':'1_1'}).submit('form');\">Toutes mes Notes</a></form>")
    assert f.forms["form"] == {"action": "/faces/A.xhtml", "champs": {"javax.faces.ViewState": "v"}}
    assert f.menu == [("Toutes mes Notes", "1_1")]


def test_page_modifiee_message_clair():
    a = Aurion("http://exemple.invalid")
    a.page, a.url = "<html>autre chose</html>", "http://exemple.invalid/"
    with pytest.raises(AurionErreur, match="a peut-être changé"):
        a._formulaire()
