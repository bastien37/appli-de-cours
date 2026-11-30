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

# Premier lancement : uv télécharge Python et keyring une fois pour toutes
Write-Host "Préparation de l'environnement (uv)…"
Push-Location $ici
& ($uvw -replace 'uvw\.exe$', 'uv.exe') sync --script serveur.py
Pop-Location

if (-not $Demarrage) { $Demarrage = (Read-Host "Lancer aussi le Carnet au démarrage de Windows ? (o/n)") -match '^[oOyY]' }
$shell = New-Object -ComObject WScript.Shell
$dossiers = @([Environment]::GetFolderPath("Desktop"))
if ($Demarrage) { $dossiers += [Environment]::GetFolderPath("Startup") }
foreach ($d in $dossiers) {
  $lnk = $shell.CreateShortcut((Join-Path $d "Carnet de cours.lnk"))
  $lnk.TargetPath = $uvw
  $lnk.Arguments = "run --gui-script serveur.py --ouvrir"
  $lnk.WorkingDirectory = $ici
  $lnk.IconLocation = "$env:SystemRoot\System32\shell32.dll,165"
  $lnk.Description = "Ouvre le Carnet de cours et lance la synchronisation WebAurion"
  $lnk.Save()
  Write-Host "Raccourci créé :" (Join-Path $d "Carnet de cours.lnk")
}
Read-Host "Terminé. Appuie sur Entrée pour fermer"
