# Zero-dependency PowerShell script to build a .vsix package for VS Code.
$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $PSScriptRoot
$pkg = Get-Content (Join-Path $repoRoot "package.json") -Raw | ConvertFrom-Json
$outVsix = Join-Path $repoRoot "$($pkg.name)-$($pkg.version).vsix"
$stage = Join-Path $env:TEMP ("vsix-stage-" + [guid]::NewGuid().ToString("N"))

try {
    $extDir = Join-Path $stage "extension"
    New-Item -ItemType Directory -Path $extDir -Force | Out-Null

    foreach ($item in @("package.json", "package.nls.json", "package.nls.zh-cn.json", "extension.js", "README.md", "README.zh-CN.md", "LICENSE", "lib", "images")) {
        $srcPath = Join-Path $repoRoot $item
        if (Test-Path $srcPath) {
            Copy-Item -Path $srcPath -Destination (Join-Path $extDir $item) -Recurse -Force
        }
    }

    $manifest = @"
<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011">
  <Metadata>
    <Identity Language="en-US" Id="$($pkg.name)" Version="$($pkg.version)" Publisher="$($pkg.publisher)"/>
    <DisplayName>$($pkg.displayName)</DisplayName>
    <Description xml:space="preserve">$($pkg.description)</Description>
    <Categories>Other</Categories>
    <Properties>
      <Property Id="Microsoft.VisualStudio.Code.Engine" Value="$($pkg.engines.vscode)"/>
    </Properties>
  </Metadata>
  <Installation>
    <InstallationTarget Id="Microsoft.VisualStudio.Code"/>
  </Installation>
  <Dependencies/>
  <Assets>
    <Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true"/>
    <Asset Type="Microsoft.VisualStudio.Services.Content.Details" Path="extension/README.md" Addressable="true"/>
    <Asset Type="Microsoft.VisualStudio.Services.Content.License" Path="extension/LICENSE" Addressable="true"/>
  </Assets>
</PackageManifest>
"@
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllText((Join-Path $stage "extension.vsixmanifest"), $manifest, $utf8NoBom)

    $contentTypes = @'
<?xml version="1.0" encoding="utf-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension=".vsixmanifest" ContentType="text/xml"/>
  <Default Extension=".json" ContentType="application/json"/>
  <Default Extension=".js" ContentType="application/javascript"/>
  <Default Extension=".md" ContentType="text/markdown"/>
  <Default Extension=".txt" ContentType="text/plain"/>
  <Default Extension=".svg" ContentType="image/svg+xml"/>
</Types>
'@
    [System.IO.File]::WriteAllText((Join-Path $stage "[Content_Types].xml"), $contentTypes, $utf8NoBom)

    $tmpZip = Join-Path $env:TEMP "$($pkg.name)-$($pkg.version).zip"
    if (Test-Path $tmpZip) { Remove-Item $tmpZip -Force }
    if (Test-Path $outVsix) { Remove-Item $outVsix -Force }

    Compress-Archive -Path "$stage\*" -DestinationPath $tmpZip
    Move-Item -Path $tmpZip -Destination $outVsix
    Write-Host "Built VSIX: $outVsix"
} finally {
    if (Test-Path $stage) {
        Remove-Item -Path $stage -Recurse -Force -ErrorAction SilentlyContinue
    }
}
