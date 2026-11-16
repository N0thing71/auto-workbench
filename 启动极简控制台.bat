@echo off
chcp 65001 >nul
cd /d "%~dp0"

powershell -NoProfile -Command ^
  "$ok = $false; try { $r = Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:22288/test' -TimeoutSec 2; if ($r.StatusCode -eq 200) { $ok = $true } } catch {}; " ^
  "if (-not $ok) { Start-Process -FilePath '%~dp0oas.exe'; for ($i=0; $i -lt 30; $i++) { Start-Sleep -Milliseconds 500; try { $r = Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:22288/test' -TimeoutSec 1; if ($r.StatusCode -eq 200) { break } } catch {} } }; " ^
  "$edge = @('C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe', 'C:\Program Files\Microsoft\Edge\Application\msedge.exe') | Where-Object { Test-Path $_ } | Select-Object -First 1; " ^
  "if ($edge) { Start-Process -FilePath $edge -ArgumentList '--app=http://127.0.0.1:22288/lite' } else { Start-Process 'http://127.0.0.1:22288/lite' }"
