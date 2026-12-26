# Builds the Windows app with the C# compiler that is part of Windows.
#   powershell -ExecutionPolicy Bypass -File apps\windows\build.ps1 [-Node path\to\node.exe]
param([string]$Node = 'node')
$ErrorActionPreference = 'Stop'

$here = $PSScriptRoot
$root = (Resolve-Path "$here\..\..").Path
$package = "$here\packages\webview2"
$packageVersion = '1.0.4443.33'
$packageHash = 'A570CB0767DB31C525040C4F889AA32CEDBD71FF92D5FC2E0E98B85F9530D44B'
$out = "$here\dist\QuakeWatch"
$version = (Get-Content "$root\package.json" -Raw | ConvertFrom-Json).version

if (-not (Test-Path "$package\LICENSE.txt")) {
  New-Item -ItemType Directory -Force "$here\packages" | Out-Null
  $zip = "$here\packages\webview2.zip"
  [Net.ServicePointManager]::SecurityProtocol = 'Tls12'
  Invoke-WebRequest -UseBasicParsing -OutFile $zip "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$packageVersion/microsoft.web.webview2.$packageVersion.nupkg"
  if ((Get-FileHash $zip -Algorithm SHA256).Hash -ne $packageHash) { throw 'The WebView2 package does not match the expected SHA-256.' }
  Expand-Archive $zip $package
}

# Recreate only this script's own output folder.
if (Test-Path $out) { Remove-Item -Recurse -Force $out }
New-Item -ItemType Directory -Force "$out\web" | Out-Null

& $Node "$here\prepare-web.mjs" "$out\web"
if ($LASTEXITCODE) { throw 'Preparing the web files failed.' }

$dlls = "$package\lib\net462\Microsoft.Web.WebView2.Core.dll", "$package\lib\net462\Microsoft.Web.WebView2.WinForms.dll"
Copy-Item ($dlls + "$package\runtimes\win-x64\native\WebView2Loader.dll") $out
Copy-Item "$package\LICENSE.txt" "$out\WebView2-LICENSE.txt"
Copy-Item "$package\NOTICE.txt" "$out\WebView2-NOTICE.txt"

$versionFile = "$here\dist\Version.cs"
"[assembly: System.Reflection.AssemblyVersion(`"$version.0`")] [assembly: System.Reflection.AssemblyFileVersion(`"$version.0`")]" | Out-File $versionFile -Encoding utf8
$csc = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
& $csc /nologo /codepage:65001 /warnaserror /optimize /target:winexe /platform:x64 "/out:$out\QuakeWatch.exe" `
  "/win32icon:$here\app.ico" "/win32manifest:$here\app.manifest" "/r:$($dlls[0])" "/r:$($dlls[1])" `
  /r:System.dll /r:System.Core.dll /r:System.Drawing.dll /r:System.Windows.Forms.dll "$here\QuakeWatch.cs" $versionFile
if ($LASTEXITCODE) { throw 'Compiling the Windows app failed.' }

$archive = "$here\dist\QuakeWatch-Windows-$version.zip"
Compress-Archive -Force -Path $out -DestinationPath $archive
"Built $out"
"Archive $archive ({0:N1} MB)" -f ((Get-Item $archive).Length / 1MB)
