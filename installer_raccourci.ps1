# Crée un raccourci « Carnet de cours » sur le Bureau (et, en option, au démarrage de Windows).
# Clic droit sur ce fichier > « Exécuter avec PowerShell ».
param([switch]$Demarrage)
$ici = Split-Path -Parent $MyInvocation.MyCommand.Path

# uvw = uv sans fenêtre de console ; installé avec uv (https://docs.astral.sh/uv/)
$uvw = (Get-Command uvw -ErrorAction SilentlyContinue).Source
if (-not $uvw) { $uvw = Join-Path $env:USERPROFILE ".local\bin\uvw.exe" }
if (-not (Test-Path $uvw)) {
  Write-Host "uv est introuvable. Installe-le d'abord :" -ForegroundColor Yellow
  Write-Host '  powershell -ExecutionPolicy ByPass -c "irm https://astral.sh/uv/install.ps1 | iex"'
  Read-Host "Appuie sur Entrée pour fermer"
  exit 1
}

# Premier lancement : uv télécharge Python et keyring une fois pour toutes (connexion Internet nécessaire ici seulement ;
# les raccourcis lancent ensuite uv en --offline, ce qui marche aussi derrière le portail Wi-Fi de l'école)
Write-Host "Préparation de l'environnement (uv)…"
Push-Location $ici
& ($uvw -replace 'uvw\.exe$', 'uv.exe') sync --script serveur.py
Pop-Location

# Lien moodlemobile:// : renvoie le jeton Moodle au Carnet après la connexion Microsoft
$cle = "HKCU:\Software\Classes\moodlemobile"
$cmd = "`"$uvw`" run --offline --gui-script `"$ici\serveur.py`" --jeton `"%1`""
$actuel = (Get-ItemProperty "Registry::HKEY_CLASSES_ROOT\moodlemobile\shell\open\command" -ErrorAction SilentlyContinue).'(default)'
if ($actuel -and $actuel -notmatch 'serveur\.py') {
  Write-Host "Le lien moodlemobile:// est déjà utilisé par une autre application (appli Moodle ?) : je n'y touche pas." -ForegroundColor Yellow
  Write-Host "Pour connecter Moodle, tu colleras le lien de retour dans Réglages."
} else {
  New-Item -Path "$cle\shell\open\command" -Force | Out-Null
  Set-ItemProperty -Path $cle -Name "(default)" -Value "URL:Carnet de cours (jeton Moodle)"
  Set-ItemProperty -Path $cle -Name "URL Protocol" -Value ""
  Set-ItemProperty -Path "$cle\shell\open\command" -Name "(default)" -Value $cmd
  Write-Host "Lien moodlemobile:// relié au Carnet de cours."
}

if (-not $Demarrage) { $Demarrage = (Read-Host "Lancer aussi le Carnet au démarrage de Windows ? (o/N)") -match '^[oOyY]' }
$shell = New-Object -ComObject WScript.Shell
$dossiers = @([Environment]::GetFolderPath("Desktop"))
$auDemarrage = Join-Path ([Environment]::GetFolderPath("Startup")) "Carnet de cours.lnk"
if ($Demarrage) { $dossiers += [Environment]::GetFolderPath("Startup") }
elseif (Test-Path $auDemarrage) { Remove-Item $auDemarrage; Write-Host "Lancement au démarrage de Windows retiré." }
foreach ($d in $dossiers) {
  $lnk = $shell.CreateShortcut((Join-Path $d "Carnet de cours.lnk"))
  $lnk.TargetPath = $uvw
  $lnk.Arguments = "run --offline --gui-script serveur.py --ouvrir"
  $lnk.WorkingDirectory = $ici
  $lnk.IconLocation = "$env:SystemRoot\System32\shell32.dll,165"
  $lnk.Description = "Ouvre le Carnet de cours et lance la synchronisation WebAurion"
  $lnk.Save()
  Write-Host "Raccourci créé :" (Join-Path $d "Carnet de cours.lnk")
}
# Raccourci « Wi-Fi EAE » : connexion au portail Wi-Fi de l'école en un double-clic
$wf = $shell.CreateShortcut((Join-Path ([Environment]::GetFolderPath("Desktop")) "Wi-Fi EAE.lnk"))
$wf.TargetPath = $uvw
$wf.Arguments = "run --offline --gui-script serveur.py --wifi"
$wf.WorkingDirectory = $ici
$wf.IconLocation = "$env:SystemRoot\System32\shell32.dll,17"
$wf.Description = "Se connecter au Wi-Fi de l'école"
$wf.Save()
Write-Host "Raccourci créé : Wi-Fi EAE"
Read-Host "Terminé. Appuie sur Entrée pour fermer"
