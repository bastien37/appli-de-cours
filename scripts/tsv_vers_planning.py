"""Convertit un export tabulé du planning WebAurion en data/planning.json.

Colonnes : début, fin, salle, code, détail (n° séance, type, groupe), intervenant, description.
Usage : python3 scripts/tsv_vers_planning.py planning.tsv
"""
import json, re, sys
from pathlib import Path

TYPES = {"CM": "Cours", "TD_TP": "TD/TP", "CO_ECRIT": "Contrôle écrit", "CO_ORAL": "Contrôle oral",
         "CONF": "Conférence", "MILT": "Militaire", "STAGE": "Stage"}

def ligne(cols):
    s, e, salle, code, detail, qui, desc = (cols + [""] * 7)[:7]
    parts = detail.split()
    num = parts[0] if parts and parts[0].isdigit() else ""
    rest = parts[1:] if num else parts
    typ = next((p for p in rest if p in TYPES), "")
    groupe = next((p for p in rest if re.match(r"^C[LM]_\d", p)), "")
    return {"debut": s, "fin": e, "salle": salle, "code": code, "seance": int(num) if num else None,
            "type": typ, "groupe": groupe, "intervenant": qui, "description": desc}

def main(src):
    vus, out = set(), []
    for raw in Path(src).read_text(encoding="utf-8").splitlines():
        if not raw.strip():
            continue
        ev = ligne(raw.split("\t"))
        cle = (ev["debut"], ev["code"], ev["groupe"])
        if cle in vus:
            continue
        vus.add(cle)
        out.append(ev)
    out.sort(key=lambda x: x["debut"])
    dest = Path(__file__).resolve().parent.parent / "data" / "planning.json"
    dest.write_text(json.dumps({"source": "WebAurion – Mon planning", "evenements": out},
                               ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"{len(out)} événements → {dest}")

if __name__ == "__main__":
    main(sys.argv[1])
