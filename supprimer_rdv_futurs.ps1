# Supprime TOUS les rendez-vous futurs du calendrier principal (Outlook classique).
# Sans option : affiche seulement la liste (aucune suppression).
#   powershell -ExecutionPolicy Bypass -File .\supprimer_rdv_futurs.ps1
#   powershell -ExecutionPolicy Bypass -File .\supprimer_rdv_futurs.ps1 -Supprimer
#   ... -Depuis "2027-01-01"          (à partir d'une autre date)
#   ... -Categorie "Aurion"           (seulement les rendez-vous de cette catégorie)
# Les rendez-vous vont dans « Éléments supprimés » : récupérables tant qu'on ne vide pas ce dossier.
# Les séries récurrentes sont ignorées (les supprimer effacerait aussi leurs occurrences passées).
param([switch]$Supprimer, [datetime]$Depuis = (Get-Date), [string]$Categorie = "")

$ol = New-Object -ComObject Outlook.Application
$cal = $ol.GetNamespace("MAPI").GetDefaultFolder(9)
Write-Host "Calendrier : $($cal.Parent.Name) › $($cal.Name)"

$cibles = @(foreach ($it in @($cal.Items)) {
  if ($it.Class -ne 26 -or $it.IsRecurring -or $it.Start -lt $Depuis) { continue }
  if ($Categorie -and -not (($it.Categories -split '\s*[;,]\s*') -contains $Categorie)) { continue }
  [pscustomobject]@{ Id = $it.EntryID; Debut = $it.Start; Titre = $it.Subject; Categories = $it.Categories }
})
$cibles = $cibles | Sort-Object Debut
$cibles | Format-Table Debut, Titre, Categories -AutoSize | Out-Host
Write-Host "$($cibles.Count) rendez-vous à partir du $($Depuis.ToString('dd/MM/yyyy HH:mm'))."

if (-not $Supprimer) { Write-Host "Aucune suppression (ajoute -Supprimer pour supprimer)."; return }
if ($cibles.Count -eq 0) { return }
if ((Read-Host "Supprimer ces $($cibles.Count) rendez-vous ? Tape OUI") -cne "OUI") { Write-Host "Annulé."; return }

$ns = $ol.GetNamespace("MAPI"); $n = 0
foreach ($c in $cibles) { try { $ns.GetItemFromID($c.Id).Delete(); $n++ } catch { Write-Warning "Échec : $($c.Titre) ($($c.Debut))" } }
Write-Host "$n rendez-vous supprimés (dans « Éléments supprimés »)."
