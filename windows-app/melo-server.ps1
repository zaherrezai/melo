# Melo for Windows: serves the app folder on http://localhost and opens it in a browser window.
# The microphone only works on https or on localhost, so the app must run from here (not from file://).
# Works with Windows PowerShell 5.1 and PowerShell 7. Nothing is installed; close this window to stop Melo.
param([int]$Port = 5180, [switch]$NoBrowser)

$ErrorActionPreference = 'Stop'
$root = Join-Path $PSScriptRoot 'app'
if (-not (Test-Path (Join-Path $root 'index.html'))) {
  Write-Host "The 'app' folder is missing next to this script. Unzip the whole Melo folder first." -ForegroundColor Red
  Read-Host 'Press Enter to close'
  exit 1
}
$rootFull = [System.IO.Path]::GetFullPath($root)

$types = @{
  '.html' = 'text/html; charset=utf-8'; '.js' = 'text/javascript; charset=utf-8'; '.mjs' = 'text/javascript; charset=utf-8'
  '.css' = 'text/css; charset=utf-8'; '.json' = 'application/json'; '.webmanifest' = 'application/manifest+json'
  '.txt' = 'text/plain; charset=utf-8'; '.png' = 'image/png'; '.svg' = 'image/svg+xml'; '.ico' = 'image/x-icon'
  '.mp3' = 'audio/mpeg'; '.wav' = 'audio/wav'; '.ogg' = 'audio/ogg'; '.woff' = 'font/woff'; '.woff2' = 'font/woff2'
  '.wasm' = 'application/wasm'; '.bin' = 'application/octet-stream'
}

# Find a free port (the same one each time if possible, so the installed app and its saved songs stay the same).
$listener = $null
foreach ($p in $Port..($Port + 20)) {
  $l = New-Object System.Net.HttpListener
  $l.Prefixes.Add("http://localhost:$p/")
  try { $l.Start(); $listener = $l; $Port = $p; break } catch { $l.Close() }
}
if (-not $listener) {
  Write-Host 'Could not start Melo: no free port found.' -ForegroundColor Red
  Read-Host 'Press Enter to close'
  exit 1
}

$url = "http://localhost:$Port/"
Write-Host ''
Write-Host "  Melo is running at $url" -ForegroundColor Green
Write-Host '  Keep this window open while you use Melo. Close it to stop.'
Write-Host ''

if (-not $NoBrowser) {
  # An app window in Edge or Chrome if we can find one, else the default browser.
  $browsers = @(
    "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
    "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
    "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
    "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
    "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
  )
  $exe = $browsers | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
  if ($exe) { Start-Process -FilePath $exe -ArgumentList "--app=$url" } else { Start-Process $url }
}

try {
  while ($listener.IsListening) {
    $ctx = $listener.GetContext()
    $res = $ctx.Response
    try {
      $path = [System.Uri]::UnescapeDataString($ctx.Request.Url.AbsolutePath)
      if ($path.StartsWith('/bank/') -or $path.StartsWith('/demo/')) {
        $packs = @{
          'mainstage' = 'synth-packs/mainstage-wav.zip'
          'outrun-nights' = 'synth-packs/outrun-nights-wav.zip'
          'drift-bell' = 'sample-packs/drift-bell-wav.zip'
          'midnight-drift' = 'sample-packs/midnight-drift-wav.zip'
        }
        $demos = @{
          '/demo/0/0' = 'sounds/files/mainstage/Slap%20House%20Bass%20-%20128bpm%20-%20F%20min.wav'
          '/demo/0/1' = 'sounds/files/mainstage/Speed%20Garage%20Bass%20-%20128bpm%20-%20F%20min.wav'
          '/demo/0/2' = 'sounds/files/mainstage/Future%20House%20Bass%20-%20128bpm%20-%20F%20min.wav'
          '/demo/0/3' = 'sounds/files/mainstage/OTT%20Mid%20Bass%20-%20128bpm%20-%20F%20min.wav'
          '/demo/0/4' = 'sounds/files/mainstage/Mainstage%20Lead%20-%20128bpm%20-%20F%20min.wav'
          '/demo/0/5' = 'sounds/files/mainstage/Hands%20Up%20Lead%20-%20128bpm%20-%20F%20min.wav'
          '/demo/0/6' = 'sounds/files/mainstage/Bounce%20Lead%20-%20128bpm%20-%20F%20min.wav'
          '/demo/0/7' = 'sounds/files/mainstage/Hypertechno%20Lead%20-%20128bpm%20-%20F%20min.wav'
          '/demo/0/8' = 'sounds/files/mainstage/Rawstyle%20Lead%20-%20128bpm%20-%20F%20min.wav'
          '/demo/0/9' = 'sounds/files/mainstage/Sugar%20Rush%20Chords%20-%20128bpm%20-%20F%20min.wav'
          '/demo/0/10' = 'sounds/files/mainstage/Anthem%20Stab%20-%20128bpm%20-%20F%20min.wav'
          '/demo/0/11' = 'sounds/files/mainstage/Trance%20Gate%20Pad%20-%20128bpm%20-%20F%20min.wav'
          '/demo/0/12' = 'sounds/files/mainstage/Breakdown%20Pad%20-%20128bpm%20-%20F%20min.wav'
          '/demo/0/13' = 'sounds/files/mainstage/Progressive%20Pluck%20-%20128bpm%20-%20F%20min.wav'
          '/demo/0/14' = 'sounds/files/mainstage/Afro%20House%20Pluck%20-%20128bpm%20-%20F%20min.wav'
          '/demo/0/15' = 'sounds/files/mainstage/Tropical%20Pluck%20-%20128bpm%20-%20F%20min.wav'
          '/demo/0/16' = 'sounds/files/mainstage/Phonk%20Bell%20-%20128bpm%20-%20F%20min.wav'
          '/demo/1/0' = 'sounds/files/outrun-nights/Outrun%20Bass%20-%20100bpm%20-%20A%20min.wav'
          '/demo/1/1' = 'sounds/files/outrun-nights/Pulse%20Bass%20-%20100bpm%20-%20A%20min.wav'
          '/demo/1/2' = 'sounds/files/outrun-nights/Midnight%20Sub%20-%20100bpm%20-%20A%20min.wav'
          '/demo/1/3' = 'sounds/files/outrun-nights/Darksynth%20Bass%20-%20100bpm%20-%20A%20min.wav'
          '/demo/1/4' = 'sounds/files/outrun-nights/Night%20Drive%20Lead%20-%20100bpm%20-%20A%20min.wav'
          '/demo/1/5' = 'sounds/files/outrun-nights/Sync%20Sweep%20Lead%20-%20100bpm%20-%20A%20min.wav'
          '/demo/1/6' = 'sounds/files/outrun-nights/Arcade%20Lead%20-%20100bpm%20-%20A%20min.wav'
          '/demo/1/7' = 'sounds/files/outrun-nights/Drift%20Lead%20-%20100bpm%20-%20A%20min.wav'
          '/demo/1/8' = 'sounds/files/outrun-nights/Horizon%20Saws%20-%20100bpm%20-%20A%20min.wav'
          '/demo/1/9' = 'sounds/files/outrun-nights/Juno%20Poly%20-%20100bpm%20-%20A%20min.wav'
          '/demo/1/10' = 'sounds/files/outrun-nights/Vapor%20Keys%20-%20100bpm%20-%20A%20min.wav'
          '/demo/1/11' = 'sounds/files/outrun-nights/Crystal%20EP%20-%20100bpm%20-%20A%20min.wav'
          '/demo/1/12' = 'sounds/files/outrun-nights/Analog%20Pluck%20-%20100bpm%20-%20A%20min.wav'
          '/demo/1/13' = 'sounds/files/outrun-nights/Neon%20Pad%20-%20100bpm%20-%20A%20min.wav'
          '/demo/1/14' = 'sounds/files/outrun-nights/Tape%20Memory%20Pad%20-%20100bpm%20-%20A%20min.wav'
          '/demo/1/15' = 'sounds/files/outrun-nights/Hall%20Choir%20-%20100bpm%20-%20A%20min.wav'
          '/demo/1/16' = 'sounds/files/outrun-nights/Strings%2084%20-%20100bpm%20-%20A%20min.wav'
          '/demo/1/17' = 'sounds/files/outrun-nights/Sunset%20Brass%20-%20100bpm%20-%20A%20min.wav'
          '/demo/1/18' = 'sounds/files/outrun-nights/Rooftop%20Stab%20-%20100bpm%20-%20A%20min.wav'
          '/demo/1/19' = 'sounds/files/outrun-nights/Laser%20Harp%20-%20100bpm%20-%20A%20min.wav'
          '/demo/1/20' = 'sounds/files/outrun-nights/Retro%20Arp%20-%20100bpm%20-%20A%20min.wav'
          '/demo/1/21' = 'sounds/files/outrun-nights/Cruise%20Sequence%20-%20100bpm%20-%20A%20min.wav'
          '/demo/1/22' = 'sounds/files/outrun-nights/Chrome%20Bells%20-%20100bpm%20-%20A%20min.wav'
          '/demo/1/23' = 'sounds/files/outrun-nights/Hex%20Tom%20-%20100bpm%20-%20A%20min.wav'
        }
        $isDemo = $demos.ContainsKey($path)
        $key = $path.Substring(6)
        if (!$isDemo -and ($ctx.Request.HttpMethod -ne 'POST' -or $ctx.Request.Headers['X-Melo-Pack'] -ne '1' -or !$packs.ContainsKey($key))) {
          $res.StatusCode = 403
          continue
        }
        $remote = $null
        try {
          [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
          $resource = if ($isDemo) { $demos[$path] } else { $packs[$key] }
          $req = [System.Net.HttpWebRequest]::Create('https://audizer.com/' + $resource)
          $req.Timeout = 45000
          $req.ReadWriteTimeout = 45000
          $req.UserAgent = 'Melo/7'
          $remote = $req.GetResponse()
          if ($remote.ResponseUri.Scheme -ne 'https' -or $remote.ContentLength -gt 220MB) { throw 'Unexpected download' }
          $res.ContentType = if ($isDemo) { 'audio/wav' } else { 'application/zip' }
          $res.Headers.Add('Cache-Control', 'no-store')
          if ($remote.ContentLength -gt 0) { $res.ContentLength64 = $remote.ContentLength } else { $res.SendChunked = $true }
          $stream = $remote.GetResponseStream()
          $buffer = New-Object byte[] 65536
          $total = 0
          while (($count = $stream.Read($buffer,0,$buffer.Length)) -gt 0) {
            $total += $count
            if ($total -gt 220MB) { throw 'Too large' }
            $res.OutputStream.Write($buffer,0,$count)
          }
        } catch {
          Write-Warning $_.Exception.Message
          try { $res.StatusCode = 502 } catch {}
        } finally { if ($remote) { $remote.Close() } }
        continue
      }
      if ($path -eq '/' -or $path -eq '') { $path = '/index.html' }
      $file = [System.IO.Path]::GetFullPath((Join-Path $rootFull ($path.TrimStart('/').Replace('/', '\'))))
      # Only files inside the app folder are served.
      if (-not $file.StartsWith($rootFull, [System.StringComparison]::OrdinalIgnoreCase) -or -not (Test-Path $file -PathType Leaf)) {
        $res.StatusCode = 404
        $bytes = [System.Text.Encoding]::UTF8.GetBytes('Not found')
      } else {
        $ext = [System.IO.Path]::GetExtension($file).ToLowerInvariant()
        $type = $types[$ext]
        if (-not $type) { $type = 'application/octet-stream' }
        $res.ContentType = $type
        $res.Headers.Add('Cache-Control', 'no-cache')
        $bytes = [System.IO.File]::ReadAllBytes($file)
      }
      $res.ContentLength64 = $bytes.Length
      if ($ctx.Request.HttpMethod -ne 'HEAD') { $res.OutputStream.Write($bytes, 0, $bytes.Length) }
    } catch {
      try { $res.StatusCode = 500 } catch {}
    } finally {
      try { $res.OutputStream.Close() } catch {}
    }
  }
} finally {
  $listener.Stop()
  $listener.Close()
}
