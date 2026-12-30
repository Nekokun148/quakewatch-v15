# Builds the Windows app with the C# compiler that is part of Windows.
#   powershell -ExecutionPolicy Bypass -File apps\windows\build.ps1 [-Node path\to\node.exe]
param([string]$Node = 'node')
$ErrorActionPreference = 'Stop'

$here = $PSScriptRoot
$root = (Resolve-Path "$here\..\..").Path
$package = "$here\packages\webview2"
$packageVersion = '1.0.4443.33'
$packageHash = 'A570CB0767DB31C525040C4F889AA32CEDBD71FF92D5FC2E0E98B85F9530D44B'
$dist = "$here\dist"
$work = "$dist\work"
$out = "$dist\QuakeWatch.exe"
$version = (Get-Content "$root\package.json" -Raw | ConvertFrom-Json).version

if (-not (Test-Path "$package\LICENSE.txt")) {
  New-Item -ItemType Directory -Force "$here\packages" | Out-Null
  $zip = "$here\packages\webview2.zip"
  [Net.ServicePointManager]::SecurityProtocol = 'Tls12'
  Invoke-WebRequest -UseBasicParsing -OutFile $zip "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$packageVersion/microsoft.web.webview2.$packageVersion.nupkg"
  if ((Get-FileHash $zip -Algorithm SHA256).Hash -ne $packageHash) { throw 'The WebView2 package does not match the expected SHA-256.' }
  Expand-Archive $zip $package
}

# Recreate only this script's own work folder.
if (Test-Path $work) { Remove-Item -Recurse -Force $work }
New-Item -ItemType Directory -Force "$work\app\web", "$work\app\bin" | Out-Null

& $Node "$here\prepare-web.mjs" "$work\app\web"
if ($LASTEXITCODE) { throw 'Preparing the web files failed.' }

$dlls = "$package\lib\net462\Microsoft.Web.WebView2.Core.dll", "$package\lib\net462\Microsoft.Web.WebView2.WinForms.dll"
Copy-Item ($dlls + "$package\runtimes\win-x64\native\WebView2Loader.dll") "$work\app\bin"
Copy-Item "$package\LICENSE.txt" "$work\app\WebView2-LICENSE.txt"
Copy-Item "$package\NOTICE.txt" "$work\app\WebView2-NOTICE.txt"
# Everything the app needs travels inside the one exe.
Add-Type -AssemblyName System.IO.Compression.FileSystem
[IO.Compression.ZipFile]::CreateFromDirectory("$work\app", "$work\app.zip", 'Optimal', $false)

$versionFile = "$work\Version.cs"
"[assembly: System.Reflection.AssemblyVersion(`"$version.0`")] [assembly: System.Reflection.AssemblyFileVersion(`"$version.0`")]" | Out-File $versionFile -Encoding utf8
$csc = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
& $csc /nologo /codepage:65001 /warnaserror /optimize /target:winexe /platform:x64 "/out:$work\QuakeWatch.exe" "/resource:$work\app.zip,app.zip" `
  "/win32icon:$here\app.ico" "/win32manifest:$here\app.manifest" "/r:$($dlls[0])" "/r:$($dlls[1])" `
  /r:System.dll /r:System.Core.dll /r:System.IO.Compression.dll /r:System.Drawing.dll /r:System.Windows.Forms.dll "$here\QuakeWatch.cs" $versionFile
if ($LASTEXITCODE) { throw 'Compiling the Windows app failed.' }

Move-Item -Force "$work\QuakeWatch.exe" $out
Remove-Item -Recurse -Force $work
"Built $out {0} ({1:N1} MB)" -f $version, ((Get-Item $out).Length / 1MB)
