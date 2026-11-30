# Carnet de cours

Appli web personnelle pour suivre ma scolarité à l'EAE (CLEAE NED) : planning, notes et moyennes, devoirs, fiches de cours.

- **Aujourd'hui** : la journée en cours, la moyenne du semestre, le prochain contrôle et les devoirs à faire.
- **Planning** : vue semaine extraite de WebAurion, avec les contrôles en rouge et des créneaux perso.
- **Notes** : moyennes par module, UE, pilier et semestre, avec les coefficients et les ECTS du règlement des études. Pour une UE en cours, l'appli indique la moyenne qu'il faut sur les modules restants pour la valider. On peut aussi ajouter des notes simulées pour voir leur effet.
- **Devoirs** : échéances, examens et import des contrôles du planning en un clic.
- **Cours** : une fiche par module, avec le lien Moodle, les prises de notes, les supports et les prochaines séances.

## Lancer l'appli

L'appli est statique, sans dépendance ni compilation. Il faut juste la servir en HTTP, car un double-clic sur `index.html` bloque la lecture des fichiers `data/` :

```bash
python3 -m http.server 8000
# puis ouvrir http://localhost:8000
```

Elle peut aussi tourner sur un Raspberry Pi (nginx ou le même serveur Python). GitHub Pages ne fonctionne avec un dépôt privé qu'avec un compte GitHub payant.

## Données

**Aucune donnée personnelle n'est versionnée.** Le `.gitignore` exclut `data/*.json` : les notes, le planning et le programme restent uniquement sur ta machine.

| Fichier (local, ignoré par Git) | Contenu | Source |
|---|---|---|
| `data/programme.json` | UE, modules, coefficients, ECTS, codes WebAurion | Règlement des études, annexe V |
| `data/notes.json` | Notes officielles | WebAurion › Scolarité › Toutes mes notes |
| `data/planning.json` | Créneaux du planning | WebAurion › Mon planning |

Les fichiers `data/*.exemple.json` montrent le format attendu. Pour tester sans tes données :

```bash
for f in data/*.exemple.json; do cp "$f" "${f/.exemple/}"; done
```

Les données perso saisies dans l'appli (devoirs, notes de cours, liens, notes simulées) restent dans le navigateur (`localStorage`) ; **Réglages › Exporter / Importer** permet de les transférer.

### Mettre à jour le planning

`scripts/tsv_vers_planning.py` convertit un export tabulé du planning (début, fin, salle, code, détail, intervenant, description) en `data/planning.json` :

```bash
python3 scripts/tsv_vers_planning.py planning.tsv
```

### Rattacher un code WebAurion à un module

Chaque module de `data/programme.json` peut avoir une liste `aurion` de codes de cours (ex. `"aurion": ["OTI"]`). Le planning s'en sert pour relier une séance à sa fiche de cours. Si le code est sur l'UE plutôt que sur un module, les séances vont au premier module de l'UE.

## Points à vérifier

- Le semestre S6 commence le 8 février 2027 dans l'appli (date du séminaire CSDP). Ajuste `debut` et `fin` dans `programme.json` si le calendrier officiel diffère.
- Le planning ne distingue pas les deux modules de l'UE 5-9 (code `ESYSEMB`).
- Le module « Vol à voile » (S6) est réservé aux PN. Il est exclu par défaut et peut être réactivé dans **Réglages**.
- Le Grand oral (UE 6.9) est en refonte dans le règlement 2025-2026 : il n'a pas encore de coefficient.
