@echo off
echo Instalando dependencias...
cd /d "%~dp0"
npm install
echo.
echo Iniciando VAR-IA-JUDO Operador (modo dev)...
npm run dev
