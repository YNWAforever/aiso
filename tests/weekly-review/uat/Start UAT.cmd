@echo off
setlocal
cd /d "%~dp0..\..\.." || exit /b 1
if not exist "node_modules\vitest\vitest.mjs" (
  echo This launcher needs the prepared AISO worktree and its locked dependencies.
  pause
  exit /b 1
)
set "CI=1"
set "WEEKLY_UAT_SERVE=1"
set "NEXT_TELEMETRY_DISABLED=1"
set "DATABASE_URL="
set "MIGRATE_DATABASE_URL="
echo Starting the local weekly review demo. No providers or shared databases.
echo When ready, open http://127.0.0.1:41934/ in your browser. Keep this window open.
powershell.exe -NoLogo -NoProfile -Command "$runtime=Get-Command node.exe -All -ErrorAction SilentlyContinue | Where-Object { $_.Version.Major -eq 24 } | Select-Object -First 1 -ExpandProperty Source; if(-not $runtime){$runtime=Get-AppxPackage 'OpenAI.CodexPrimaryRuntime*' -ErrorAction SilentlyContinue | ForEach-Object { Join-Path $_.InstallLocation 'dependencies\node\bin\node.exe' } | Where-Object { (Test-Path -LiteralPath $_) -and (Get-Item -LiteralPath $_).VersionInfo.FileMajorPart -eq 24 } | Select-Object -First 1}; if(-not $runtime){Write-Host 'This demo requires Node 24.';exit 1}; & $runtime node_modules/vitest/vitest.mjs run --config tests/weekly-review/uat/config.ts; exit $LASTEXITCODE"
if errorlevel 1 (
  echo If the demo is already running, use the browser link above.
  pause
  exit /b 1
)
endlocal
