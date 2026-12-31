param(
  [string]$Directory = 'release',
  [string]$Version = (Get-Content -Raw -LiteralPath 'package.json' | ConvertFrom-Json).version
)
$ErrorActionPreference = 'Stop'
$unpacked = Join-Path $Directory 'win-unpacked'
$resources = Join-Path $unpacked 'resources'
$helpers = Join-Path $resources 'app.asar.unpacked/out/main'
$products = @(
  (Join-Path $Directory "Tabula-$Version-Setup.exe")
  (Join-Path $unpacked 'Tabula.exe')
  foreach ($name in 'Trash','Clipboard','Attributes','FileLocks','Folders','ArchiveCommands') {
    Join-Path $helpers "Tabula$name.exe"
  }
)
foreach ($path in $products) {
  $info = (Get-Item -LiteralPath $path).VersionInfo
  if ($info.ProductName -cne 'Tabula' -or $info.ProductVersion -cne $Version) {
    throw "Unexpected product metadata in $path ($($info.ProductName) $($info.ProductVersion)). Expected Tabula $Version."
  }
  Write-Output "$(Split-Path -Leaf $path)  $($info.ProductName)  $($info.ProductVersion)"
}

foreach ($document in 'PRIVACY.md','CODE_SIGNING.md') {
  $target = if ($document -eq 'PRIVACY.md') { 'PRIVACY.txt' } else { $document }
  $expectedHash = (Get-FileHash -LiteralPath (Join-Path 'docs' $document)).Hash
  if ((Get-FileHash -LiteralPath (Join-Path $resources $target)).Hash -ne $expectedHash) {
    throw "Packaged $target does not match $document"
  }
}

$decoder = Join-Path $resources 'seven'
$expected = 'archive.wasm','seven-worker.cjs','THIRD-PARTY-NOTICES.txt','wasm_exec.cjs'
$actual = (Get-ChildItem -LiteralPath $decoder -File -Recurse).Name
if (Compare-Object $expected $actual) { throw "Unexpected decoder files in $decoder" }
$licenses = Get-Content -LiteralPath (Join-Path $decoder 'THIRD-PARTY-NOTICES.txt') -Raw
if ($licenses -notmatch 'github.com/bodgit/sevenzip@' -or $licenses -notmatch 'github.com/nwaples/rardecode/v2@' -or $licenses -match 'unrar restriction') {
  throw 'Unexpected archive decoder license inventory'
}
