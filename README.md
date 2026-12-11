# Carnet de cours

Appli web personnelle pour suivre ma scolarité à l'EAE (CLEAE NED) : planning, notes et moyennes, devoirs, fiches de cours.

- **Aujourd'hui** : la journée en cours, la moyenne du semestre, le prochain contrôle et les devoirs à faire.
- **Planning** : vue semaine extraite de WebAurion, avec les contrôles en rouge et des créneaux perso.
- **Notes** : moyennes par module, UE, pilier et semestre, avec les coefficients et les ECTS du règlement des études. Pour une UE en cours, l'appli indique la moyenne qu'il faut sur les modules restants pour la valider. On peut aussi ajouter des notes simulées pour voir leur effet.
- **Devoirs** : échéances, examens et import des contrôles du planning en un clic.
- **Cours** : une fiche par module, avec le cours Moodle correspondant, ses documents, tes prises de notes, les prochaines séances et un **dossier de révision** à télécharger.
- **Nouveautés et alertes** : nouvelle note, contrôle ajouté, créneau ou salle modifiés, nouveau document ou devoir Moodle. Tu les vois dans l'appli, en notification Windows et, si tu veux, sur ton téléphone (ntfy).
- **Révisions proposées** : avant chaque contrôle des trois semaines à venir, des séances sont placées dans tes TPA libres (ou en soirée), plus nombreuses pour les gros coefficients.
- **Planning dans Outlook** (Outlook classique) : **Réglages › Envoyer le planning dans Outlook** écrit les séances dans un calendrier « Carnet de cours », avec le lieu, une catégorie de couleur par matière, « Contrôle » en rouge et un rappel la veille. L'option peut s'exécuter après chaque synchro. Le lien `planning.ics` reste disponible pour les autres agendas, mais un abonnement Outlook n'en garde pas les couleurs.
- **Recherche globale** (en haut) : cours, séances, salles, profs, devoirs, documents Moodle, notes.
- **Heures** (onglet Cours) : heures faites et prévues par matière, cours / TD / contrôles, séances restantes.
- **Wi-Fi de l'école** : connexion au portail captif avec tes identifiants WebAurion, par le bouton dans Réglages, l'icône **Wi-Fi EAE** du Bureau, ou automatiquement quand le portail réapparaît (option).
- **Thème** clair, sombre ou automatique (Réglages › Apparence).
- **Installable** (PWA) : depuis le navigateur, « Installer l'application ». Elle s'ouvre ensuite hors ligne avec les dernières données reçues.

## Lancer en un clic (Windows)

Tout passe par [uv](https://docs.astral.sh/uv/). Il installe lui-même Python et la dépendance `keyring`, déclarée en tête de `serveur.py` (PEP 723). Pas besoin d'installer Python ni de lancer `pip`.

1. Installe uv, une seule fois, dans PowerShell :
   ```powershell
   powershell -ExecutionPolicy ByPass -c "irm https://astral.sh/uv/install.ps1 | iex"
   ```
2. Fais un clic droit sur **`installer_raccourci.ps1`**, puis **Exécuter avec PowerShell**. Le script prépare l'environnement (`uv sync --script`) et crée l'icône **Carnet de cours** sur le Bureau. Le lancement au démarrage de Windows est désactivé par défaut. Tu peux l'activer ou le désactiver dans **Réglages › Synchronisation**. Le raccourci appelle `uvw run --gui-script serveur.py --ouvrir`, c'est-à-dire uv sans fenêtre de console.
3. Double-clique sur l'icône. Le serveur démarre en arrière-plan et l'appli s'ouvre dans le navigateur. Si le serveur tourne déjà, un double-clic ouvre simplement l'appli.

Pour arrêter le serveur : **Réglages › Arrêter le serveur**. Son journal se trouve dans `%USERPROFILE%\.config\carnet-cours\serveur.log`. Sans raccourci, un double-clic sur **`Carnet de cours.bat`** fait la même chose.

## Lancer en ligne de commande

```bash
uv run serveur.py            # puis ouvrir http://localhost:8000
uv run serveur.py --ouvrir   # ouvre aussi le navigateur
```

Le serveur local sert l'appli **et** synchronise WebAurion tout seul :

1. Dans **Réglages › Synchronisation WebAurion**, saisis ton identifiant et ton mot de passe WebAurion. Le serveur teste la connexion avant d'enregistrer quoi que ce soit.
2. Il récupère ensuite ton planning (3 semaines en arrière, 10 mois en avant) et toutes tes notes, puis recommence à l'intervalle choisi (2 h par défaut, 30 min minimum). L'appli ouverte se met à jour d'elle-même.
3. Une note dont le code WebAurion n'est pas encore relié à un module apparaît en haut de l'onglet **Notes**, pour que tu la rattaches une fois.

### Moodle

La connexion Moodle de l'école passe par Microsoft. Le serveur ne peut donc pas utiliser ton mot de passe : il utilise un **jeton**, comme l'appli mobile Moodle.

1. **Réglages › Moodle › Connecter Moodle** ouvre la page de connexion de l'école.
2. Après la connexion, Moodle renvoie vers un lien `moodlemobile://`. `installer_raccourci.ps1` a relié ce lien au Carnet : accepte l'ouverture, et le jeton est enregistré.
3. Le jeton expire au bout de quelques jours. L'appli te prévient, et **Renouveler le jeton** refait l'étape 1 en un clic.

Une fois connecté, le serveur récupère tes cours, leurs documents et les échéances (devoirs, tests). En secours, tu peux coller le lien d'export du calendrier Moodle (Calendrier › Exporter), qui n'expire pas. Il sert pour les échéances quand le jeton a expiré.

### Fiches de révision

Dans la fiche d'un cours, **Télécharger le dossier de révision** produit un zip. Il contient les supports Moodle du cours, tes notes de cours et un `CONSIGNE.md` avec le message à donner à Claude, qui en tire une fiche de révision et un quiz corrigé.

**Où vont les identifiants ?** Jamais dans le dépôt. Ils vont dans le trousseau du système via `keyring` : Gestionnaire d'identifiants sous Windows, Trousseau sous macOS, Secret Service sous Linux. Si le trousseau n'est pas disponible, ils sont dans `~/.config/carnet-cours/identifiants.json`, lisible par ton seul compte (droits 600). **Réglages › Oublier** les efface.

**Sécurité.** Par défaut, le serveur n'écoute que sur ta machine (`127.0.0.1`). `--hote 0.0.0.0` l'ouvre au réseau local, par exemple sur un Raspberry Pi : n'importe qui sur ce réseau pourra alors voir tes notes. Ne fais pas ça sur un Wi-Fi partagé.

Sans synchronisation, `uv run -m http.server 8000` suffit pour servir l'appli avec les fichiers `data/` existants.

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

Les données perso saisies dans l'appli (devoirs, notes de cours, liens, notes simulées) sont gardées dans le navigateur. Avec le serveur, elles sont aussi enregistrées dans `data/perso.json`, avec 30 jours de sauvegardes quotidiennes dans `~/.config/carnet-cours/sauvegardes/`. **Réglages › Exporter / Importer** reste disponible.

Fichiers produits par la synchro, tous ignorés par Git : `notes.json`, `planning.json`, `moodle.json`, `alertes.json`, `perso.json` et `moodle_fichiers/` (le cache des supports).

### Import manuel du planning

`scripts/tsv_vers_planning.py` convertit un export tabulé du planning (début, fin, salle, code, détail, intervenant, description) en `data/planning.json` :

```bash
uv run scripts/tsv_vers_planning.py planning.tsv
```

### Rattacher un code WebAurion à un module

Chaque module de `data/programme.json` peut avoir une liste `aurion` de codes de cours (ex. `"aurion": ["OTI"]`), utilisée par le planning, et une liste `notes_aurion` de codes de notes (ex. `"CL_25_1A_PA_CO_STATS"`), utilisée par la synchronisation des notes. Si le code est sur l'UE plutôt que sur un module, les séances vont au premier module de l'UE.

## Points à vérifier

- Le semestre S6 commence le 8 février 2027 dans l'appli (date du séminaire CSDP). Ajuste `debut` et `fin` dans `programme.json` si le calendrier officiel diffère.
- Le planning ne distingue pas les deux modules de l'UE 5-9 (code `ESYSEMB`).
- Le module « Vol à voile » (S6) est réservé aux PN. Il est exclu par défaut et peut être réactivé dans **Réglages**.
- Le Grand oral (UE 6.9) est en refonte dans le règlement 2025-2026 : il n'a pas encore de coefficient.

## Tests

```bash
uv run --with pytest --with keyring python -m pytest -q tests
```

Les tests utilisent des pages WebAurion et Moodle factices, sans réseau ni données réelles. Ils couvrent le décodage des pages, la détection des nouveautés, le jeton Moodle, la sécurité du serveur (origine, fichiers interdits, mot de passe jamais renvoyé) et la sauvegarde des données perso. Si l'école modifie WebAurion, la synchro affiche un message explicite. Après trois échecs d'affilée, une alerte prévient.
