@echo off
setlocal EnableExtensions

set "NODE_BIN="

for /f "delims=" %%I in ('where node 2^>nul') do (
  if not defined NODE_BIN if exist "%%~fI" set "NODE_BIN=%%~fI"
)

if not defined NODE_BIN if exist "C:\Program Files\nodejs\node.exe" set "NODE_BIN=C:\Program Files\nodejs\node.exe"
if not defined NODE_BIN if defined NVM_SYMLINK if exist "%NVM_SYMLINK%\node.exe" set "NODE_BIN=%NVM_SYMLINK%\node.exe"
if not defined NODE_BIN if defined VOLTA_HOME if exist "%VOLTA_HOME%\bin\node.exe" set "NODE_BIN=%VOLTA_HOME%\bin\node.exe"
if not defined NODE_BIN if defined USERPROFILE if exist "%USERPROFILE%\scoop\shims\node.exe" set "NODE_BIN=%USERPROFILE%\scoop\shims\node.exe"
if not defined NODE_BIN set "NODE_BIN=node"

"%NODE_BIN%" "%~dp0clause-opencode-host.mjs"
exit /b %ERRORLEVEL%
