@echo off
REM Starts the AirLLM bridge. Set AIRLLM_MODEL to a Hugging Face repo id or folder.
cd /d "%~dp0"
if exist .venv\Scripts\activate.bat call .venv\Scripts\activate.bat
if "%AIRLLM_MODEL%"=="" set /p AIRLLM_MODEL=Model to run (for example Qwen/Qwen2.5-72B-Instruct): 
python server.py --model "%AIRLLM_MODEL%" %*
pause
