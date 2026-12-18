@echo off
cd /d "%~dp0"
echo Keep this window open while you use the shop. Close it to stop the shop.
node server.js --open
pause
