@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

if exist "local_python.cmd" call "local_python.cmd"

if not defined COMFY_PY (
    if defined ASTERISM_COMFY_DIR (
        set "COMFY_PY=%ASTERISM_COMFY_DIR%\python_embeded\python.exe"
    )
)

if defined COMFY_PY (
    if exist "%COMFY_PY%" (
        "%COMFY_PY%" server\server.py --open
        goto :done
    )
)

python server\server.py --open

:done
pause
endlocal
