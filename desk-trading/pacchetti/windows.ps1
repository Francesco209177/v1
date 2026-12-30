# Il desk su un PC Windows, solo per le analisi. Non serve essere amministratori e non cambia niente di Windows: tutto sta nella cartella dell'utente.
#
#   irm https://raw.githubusercontent.com/Francesco209177/v1/claude/new-session-iqz96h/desk-trading/pacchetti/windows.ps1 | iex
#
# Installa Bun (il programma che fa girare le analisi) se manca, scarica il codice in <utente>\v1\desk-trading e aggiunge il comando «desk».
# Rilanciato, aggiorna il codice: regole, dati e chiave restano come sono. Per togliere tutto si cancellano le cartelle v1 e .bun.
& {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
  $ramo = 'claude/new-session-iqz96h'
  $programmi = Join-Path $env:USERPROFILE '.bun\bin'
  $bun = Join-Path $programmi 'bun.exe'
  if (-not (Test-Path $bun)) {
    Write-Host 'Installo Bun...'
    # in un processo a parte: il suo programma di installazione puo' chiudere la finestra
    powershell -NoProfile -ExecutionPolicy Bypass -Command 'irm https://bun.sh/install.ps1 | iex' | Out-Null
    if (-not (Test-Path $bun)) { Write-Host 'Bun non si installa: forse questo PC blocca i programmi nuovi. Per guardare i desk resta il sito.'; return }
  }
  Write-Host 'Scarico il codice del desk...'
  $lavoro = Join-Path ([IO.Path]::GetTempPath()) ('desk-' + [Guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $lavoro | Out-Null
  try {
    Invoke-WebRequest -UseBasicParsing "https://codeload.github.com/Francesco209177/v1/zip/refs/heads/$ramo" -OutFile (Join-Path $lavoro 'v1.zip')
    Expand-Archive (Join-Path $lavoro 'v1.zip') -DestinationPath $lavoro
    $nuovo = Join-Path (Get-ChildItem $lavoro -Directory | Select-Object -First 1).FullName 'desk-trading'
    $dove = Join-Path $env:USERPROFILE 'v1\desk-trading'
    # le regole gia' portate dal PC dei desk non si toccano
    if (Test-Path (Join-Path $dove 'REGOLE.md')) { Remove-Item (Join-Path $nuovo 'REGOLE.md') -ErrorAction SilentlyContinue }
    New-Item -ItemType Directory -Force -Path $dove | Out-Null
    Copy-Item (Join-Path $nuovo '*') $dove -Recurse -Force
  } finally { Remove-Item $lavoro -Recurse -Force -ErrorAction SilentlyContinue }
  Set-Content (Join-Path $programmi 'desk.cmd') -Encoding ASCII -Value @('@echo off', 'chcp 65001 >nul', '"%USERPROFILE%\.bun\bin\bun.exe" "%USERPROFILE%\v1\desk-trading\pacchetti\desk.ts" %*')
  if (($env:Path -split ';') -notcontains $programmi) { $env:Path = "$programmi;$env:Path" }
  Write-Host 'Fatto. Scrivi: desk'
}
