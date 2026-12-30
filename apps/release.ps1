# Builds the files to give to other people into release\<version>. Nothing is uploaded.
#   powershell -ExecutionPolicy Bypass -File apps\release.ps1 [-Node path\to\node.exe] [-WindowsOnly]
# The first Android release also creates the signing key. Only you type its password; it is never saved.
param([string]$Node = 'node', [string]$KeyFolder = "$env:USERPROFILE\QuakeWatch-key", [switch]$WindowsOnly)
$ErrorActionPreference = 'Stop'

$root = (Resolve-Path "$PSScriptRoot\..").Path
$version = (Get-Content "$root\package.json" -Raw | ConvertFrom-Json).version
$out = "$root\release\$version"
$key = Join-Path $KeyFolder 'quakewatch-release.p12'

function Read-Password([string]$Prompt) {
  $secret = Read-Host $Prompt -AsSecureString
  [Net.NetworkCredential]::new('', $secret).Password
}

function Find-Keytool {
  $settings = cmd /c 'java -XshowSettings:properties -version 2>&1' | Out-String
  if ($settings -notmatch 'java\.home = (.+)') { throw 'JDK 17以上が必要です。' }
  Join-Path $Matches[1].Trim() 'bin\keytool.exe'
}

if (-not (Get-Command $Node -ErrorAction SilentlyContinue)) { throw 'Node.jsが見つかりません。-Node で node.exe の場所を指定してください。' }
New-Item -ItemType Directory -Force $out | Out-Null

# The published source must be the one these files are built from.
if (git -C $root status --porcelain -- apps audio css data js index.html package.json scripts THIRD_PARTY_NOTICES.md) {
  Write-Warning 'コミットしていない変更があります。配布する前にコミットし、もう一度作ってください。'
}

$given = $env:QUAKEWATCH_KEYSTORE_PASS
try {
  # Everything that needs an answer comes first.
  if (-not $WindowsOnly) {
    $keytool = Find-Keytool
    if (-not (Test-Path $key)) {
      Write-Host "`nAndroid版の署名鍵を作ります。"
      Write-Host 'この鍵かパスワードをなくすと、配ったアプリを更新できなくなります。'
      Write-Host 'パスワードはパスワード管理アプリなどに控え、人には教えないでください。入力は「*」で表示します。'
      while (-not $env:QUAKEWATCH_KEYSTORE_PASS) {
        $new = Read-Password '新しいパスワード（半角12文字以上）'
        if ($new -notmatch '^[\x21-\x7e]{12,}$') { Write-Host '空白を除く半角12文字以上で入れてください。' }
        elseif ((Read-Password '確認のため、もう一度') -cne $new) { Write-Host '2回の入力が違います。はじめから入れ直してください。' }
        else { $env:QUAKEWATCH_KEYSTORE_PASS = $new }
      }
      New-Item -ItemType Directory -Force $KeyFolder | Out-Null
      # The certificate is public, so it names the app and not a person.
      & $keytool -genkeypair -keystore $key -storetype PKCS12 '-storepass:env' QUAKEWATCH_KEYSTORE_PASS -alias quakewatch -keyalg RSA -keysize 4096 -validity 36500 -dname 'CN=QuakeWatch'
      if ($LASTEXITCODE) { throw '鍵を作れませんでした。' }
      Write-Host "鍵を作りました：$key"
      Write-Host 'このファイルを、USBメモリーなど別の場所にもコピーしてください。GitHubには入れないでください。'
    }
    while ($true) {
      if (-not $env:QUAKEWATCH_KEYSTORE_PASS) { $env:QUAKEWATCH_KEYSTORE_PASS = Read-Password '署名鍵のパスワード' }
      if ($env:QUAKEWATCH_KEYSTORE_PASS) { & $keytool -list -keystore $key '-storepass:env' QUAKEWATCH_KEYSTORE_PASS | Out-Null }
      if ($env:QUAKEWATCH_KEYSTORE_PASS -and -not $LASTEXITCODE) { break }
      if ($given) { throw '署名鍵のパスワードが違います。' }
      Write-Host 'パスワードが違います。中止するときは Ctrl+C を押してください。'
      $env:QUAKEWATCH_KEYSTORE_PASS = $null
    }
  }

  Write-Host "`nWindows版を作っています…"
  & "$root\apps\windows\build.ps1" -Node $Node | Out-Null
  Copy-Item "$root\apps\windows\dist\QuakeWatch.exe" $out

  if (-not $WindowsOnly) {
    Write-Host 'Android版を作っています…'
    $env:QUAKEWATCH_KEYSTORE = $key
    & $Node "$root\apps\android\build.mjs" --release
    if ($LASTEXITCODE) { throw 'Android版を作れませんでした。' }
    Copy-Item "$root\apps\android\dist\QuakeWatch-Android-$version.apk" $out
  }
} finally {
  $env:QUAKEWATCH_KEYSTORE_PASS = $given
  $env:QUAKEWATCH_KEYSTORE = $null
}

$files = Get-ChildItem $out -File | Where-Object { $_.Extension -in '.exe', '.apk' } | Sort-Object Name
$sums = $files | ForEach-Object { '{0}  {1}' -f (Get-FileHash $_.FullName -Algorithm SHA256).Hash.ToLower(), $_.Name }
[IO.File]::WriteAllText("$out\SHA256SUMS.txt", ($sums -join "`n") + "`n")
Write-Host "`nできたファイル：$out"
$files | ForEach-Object { Write-Host ('  {0}  {1:N1} MB' -f $_.Name, ($_.Length / 1MB)) }
