# Crée un raccourci « Carnet de cours » sur le Bureau (et, en option, au démarrage de Windows).
# Clic droit sur ce fichier > « Exécuter avec PowerShell ».
param([switch]$Demarrage)
if (-not $Demarrage) { $Demarrage = (Read-Host "Lancer aussi le Carnet au démarrage de Windows ? (o/n)") -match '^[oOyY]' }
$ici = Split-Path -Parent $MyInvocation.MyCommand.Path
$cible = Join-Path $ici "Carnet de cours.bat"
$shell = New-Object -ComObject WScript.Shell
$dossiers = @([Environment]::GetFolderPath("Desktop"))
if ($Demarrage) { $dossiers += [Environment]::GetFolderPath("Startup") }
foreach ($d in $dossiers) {
  $lnk = $shell.CreateShortcut((Join-Path $d "Carnet de cours.lnk"))
  $lnk.TargetPath = $cible
  $lnk.WorkingDirectory = $ici
  $lnk.WindowStyle = 7            # réduit : la console du .bat ne fait que passer
  $lnk.IconLocation = "$env:SystemRoot\System32\shell32.dll,165"
  $lnk.Description = "Ouvre le Carnet de cours et lance la synchronisation WebAurion"
  $lnk.Save()
  Write-Host "Raccourci créé :" (Join-Path $d "Carnet de cours.lnk")
}
