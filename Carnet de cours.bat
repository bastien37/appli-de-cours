@echo off
rem Lance le Carnet de cours avec uv, sans fenetre de console, et ouvre l'appli dans le navigateur.
rem Si le serveur tourne deja, un double-clic ouvre simplement l'appli.
cd /d "%~dp0"
set "UVW=uvw"
where uvw >nul 2>nul || set "UVW=%USERPROFILE%\.local\bin\uvw.exe"
if exist "%UVW%" goto lancer
where uvw >nul 2>nul && goto lancer
echo uv est introuvable. Pour l'installer, ouvre PowerShell et tape :
echo   powershell -ExecutionPolicy ByPass -c "irm https://astral.sh/uv/install.ps1 ^| iex"
echo puis relance ce fichier.
pause
exit /b 1
:lancer
start "" "%UVW%" run --offline --gui-script serveur.py --ouvrir
