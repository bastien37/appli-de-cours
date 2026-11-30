@echo off
rem Lance le Carnet de cours sans fenetre de console et ouvre l'appli dans le navigateur.
rem Double-clic : demarre le serveur (ou ouvre juste l'appli s'il tourne deja).
cd /d "%~dp0"
where pyw >nul 2>nul && (start "" pyw -3 serveur.py --ouvrir & exit /b)
where pythonw >nul 2>nul && (start "" pythonw serveur.py --ouvrir & exit /b)
echo Python est introuvable. Installe-le depuis https://www.python.org/downloads/
echo (coche "Add python.exe to PATH" pendant l'installation), puis relance ce fichier.
pause
