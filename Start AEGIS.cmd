@echo off
title AEGIS - demonstration (close this window to stop it)
cd /d "%~dp0"
echo Starting AEGIS with the fictional demonstration people. The browser opens when it is ready.
echo Sign-in details: .demo-data\demo-accounts.txt    Authenticator codes, for setting a new password: "Demo code.cmd"
start "" /b powershell -NoProfile -WindowStyle Hidden -Command "for(;;){try{Invoke-WebRequest http://localhost:3200/sign-in -UseBasicParsing -TimeoutSec 90 | Out-Null; break}catch{Start-Sleep 2}}; Start-Process http://localhost:3200"
node scripts\dev-server.mjs --demo --port 3200
