@echo off
chcp 65001 >nul
rem Inicia o PixelForma CRM no Windows. Pode ser aberto com dois cliques.
cd /d "%~dp0.."
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js nao encontrado. Instale a versao 22 LTS em https://nodejs.org e rode de novo.
  pause
  exit /b 1
)
node scripts\iniciar.mjs
pause
