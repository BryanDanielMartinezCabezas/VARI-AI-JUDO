@echo off
:: ============================================================
:: setup_env.bat — Crea el entorno virtual del backend
:: Usa Python 3.10 y PyTorch CUDA 12.4 (compatible RTX 5050)
:: ============================================================

set PY310=C:\Users\Briller\AppData\Local\Programs\Python\Python310\python.exe

echo [1/4] Creando entorno virtual con Python 3.10...
"%PY310%" -m venv .venv
if errorlevel 1 (
    echo ERROR: No se pudo crear el venv. Verifica que Python 3.10 este instalado.
    pause & exit /b 1
)

echo [2/4] Instalando PyTorch 2.x con CUDA 12.4...
call .venv\Scripts\activate.bat
pip install torch torchvision --index-url https://download.pytorch.org/whl/cu124
if errorlevel 1 (
    echo ERROR al instalar PyTorch. Verifica conexion a internet.
    pause & exit /b 1
)

echo [3/4] Instalando dependencias del backend...
pip install -r requirements.txt
if errorlevel 1 (
    echo ERROR al instalar requirements.txt
    pause & exit /b 1
)

echo [4/4] Verificando GPU...
python -c "import torch; print('CUDA disponible:', torch.cuda.is_available()); print('GPU:', torch.cuda.get_device_name(0) if torch.cuda.is_available() else 'N/A')"

echo.
echo ============================================================
echo  Entorno listo. Para activarlo en el futuro:
echo    .venv\Scripts\activate.bat       (cmd)
echo    .venv\Scripts\Activate.ps1       (PowerShell)
echo  Para correr el servidor:
echo    uvicorn main:app --reload --port 8000
echo ============================================================
pause
