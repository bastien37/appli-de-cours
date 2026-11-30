# Carnet de cours

Appli web personnelle pour suivre ma scolarité à l'EAE (CLEAE NED) : planning, notes et moyennes, devoirs, fiches de cours.

- **Aujourd'hui** : la journée en cours, la moyenne du semestre, le prochain contrôle et les devoirs à faire.
- **Planning** : vue semaine extraite de WebAurion, avec les contrôles en rouge et des créneaux perso.
- **Notes** : moyennes par module, UE, pilier et semestre, avec les coefficients et les ECTS du règlement des études. Pour une UE en cours, l'appli indique la moyenne qu'il faut sur les modules restants pour la valider. On peut aussi ajouter des notes simulées pour voir leur effet.
- **Devoirs** : échéances, examens et import des contrôles du planning en un clic.
- **Cours** : une fiche par module, avec le lien Moodle, les prises de notes, les supports et les prochaines séances.

## Lancer en un clic (Windows)

1. Installe Python depuis [python.org](https://www.python.org/downloads/) en cochant **Add python.exe to PATH**, puis, dans un terminal : `pip install keyring` (pour ranger tes identifiants dans le Gestionnaire d'identifiants Windows).
2. Fais un clic droit sur **`installer_raccourci.ps1`**, puis **Exécuter avec PowerShell**. Le script crée l'icône **Carnet de cours** sur le Bureau et propose aussi de lancer l'appli au démarrage de Windows.
3. Double-clique sur l'icône. Le serveur démarre en arrière-plan, sans fenêtre, et l'appli s'ouvre dans ton navigateur. Si le serveur tourne déjà, un double-clic ouvre simplement l'appli.

Le serveur continue à synchroniser quand l'onglet est fermé. Pour l'arrêter : **Réglages › Arrêter le serveur**. Son journal se trouve dans `%USERPROFILE%\.config\carnet-cours\serveur.log`.

Sans raccourci, un double-clic sur **`Carnet de cours.bat`** fait la même chose.

## Lancer en ligne de commande

```bash
python3 serveur.py
# puis ouvrir http://localhost:8000
```

Le serveur local sert l'appli **et** synchronise WebAurion tout seul :

1. Dans **Réglages › Synchronisation WebAurion**, saisis ton identifiant et ton mot de passe WebAurion. Le serveur teste la connexion avant d'enregistrer quoi que ce soit.
2. Il récupère ensuite ton planning (3 semaines en arrière, 10 mois en avant) et toutes tes notes, puis recommence à l'intervalle choisi (2 h par défaut, 30 min minimum). L'appli ouverte se met à jour d'elle-même.
3. Une note dont le code WebAurion n'est pas encore relié à un module apparaît en haut de l'onglet **Notes**, pour que tu la rattaches une fois.

**Où vont les identifiants ?** Jamais dans le dépôt. Si le module `keyring` est installé (`pip install keyring`), ils vont dans le trousseau du système (Trousseau macOS, Gestionnaire d'identifiants Windows, Secret Service sous Linux). Sinon, ils sont dans `~/.config/carnet-cours/identifiants.json`, lisible par ton seul compte (droits 600). **Réglages › Oublier** les efface.

**Sécurité.** Par défaut, le serveur n'écoute que sur ta machine (`127.0.0.1`). `--hote 0.0.0.0` l'ouvre au réseau local, par exemple sur un Raspberry Pi : n'importe qui sur ce réseau pourra alors voir tes notes. Ne fais pas ça sur un Wi-Fi partagé.

Sans synchronisation, `python3 -m http.server 8000` suffit pour servir l'appli avec les fichiers `data/` existants.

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

### Import manuel du planning

`scripts/tsv_vers_planning.py` convertit un export tabulé du planning (début, fin, salle, code, détail, intervenant, description) en `data/planning.json` :

```bash
python3 scripts/tsv_vers_planning.py planning.tsv
```

### Rattacher un code WebAurion à un module

Chaque module de `data/programme.json` peut avoir une liste `aurion` de codes de cours (ex. `"aurion": ["OTI"]`), utilisée par le planning, et une liste `notes_aurion` de codes de notes (ex. `"CL_25_1A_PA_CO_STATS"`), utilisée par la synchronisation des notes. Si le code est sur l'UE plutôt que sur un module, les séances vont au premier module de l'UE.

## Points à vérifier

- Le semestre S6 commence le 8 février 2027 dans l'appli (date du séminaire CSDP). Ajuste `debut` et `fin` dans `programme.json` si le calendrier officiel diffère.
- Le planning ne distingue pas les deux modules de l'UE 5-9 (code `ESYSEMB`).
- Le module « Vol à voile » (S6) est réservé aux PN. Il est exclu par défaut et peut être réactivé dans **Réglages**.
- Le Grand oral (UE 6.9) est en refonte dans le règlement 2025-2026 : il n'a pas encore de coefficient.
