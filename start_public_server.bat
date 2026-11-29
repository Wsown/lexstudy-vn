@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo ======================================================================
echo   LEXSTUDY VN - MO SERVER CONG KHAI CHO MOI MANG TRUY CAP (CLOUDFLARE)
echo ======================================================================
where cloudflared >nul 2>nul
if %errorlevel% neq 0 (
    echo [!] Chua tim thay cloudflared. Dang cai dat tu dong qua winget...
    winget install --id Cloudflare.cloudflared --accept-package-agreements --accept-source-agreements
)
echo [*] Dang khoi dong Backend LexStudy VN tai cong 8000...
start "LexStudy VN Backend" cmd /k "cd /d "%~dp0" && python run.py"
timeout /t 3 >nul
echo [*] Dang tao duong link HTTPS cong khai (Copy link https://...trycloudflare.com ben duoi gui cho nhom):
cloudflared tunnel --url http://localhost:8000
pause
