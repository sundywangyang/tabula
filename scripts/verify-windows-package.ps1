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

foreach ($script in 'ext-host-bootstrap.mjs','sdk/@tabula/ext-api.js') {
  $runtime = Join-Path $helpers "ext-host/$script"
  if (!(Test-Path -LiteralPath $runtime -PathType Leaf) -or (Get-Item -LiteralPath $runtime).Length -eq 0) {
    throw "Missing extension runtime file $script"
  }
}
$decoder = Join-Path $resources 'seven'
foreach ($extension in 'sample-file-stats','recent-files') {
  foreach ($file in 'package.json','extension.js') {
    $relative = "extensions/$extension/$file"
    if ((Get-FileHash -LiteralPath (Join-Path $resources $relative)).Hash -ne (Get-FileHash -LiteralPath $relative).Hash) {
      throw "Packaged extension file differs from $relative"
    }
  }
}
$catalog = Join-Path $resources 'extension-store/catalog.json'
if ((Get-FileHash -LiteralPath $catalog).Hash -ne (Get-FileHash -LiteralPath 'extension-store/catalog.json').Hash) {
  throw 'Packaged extension catalog does not match the source'
}
foreach ($entry in (Get-Content -Raw -Encoding UTF8 -LiteralPath $catalog | ConvertFrom-Json)) {
  $file = Join-Path $resources "extension-store/$($entry.name)/extension.js"
  if ((Get-FileHash -LiteralPath $file).Hash -ne $entry.sha256) { throw "Unexpected checksum for $file" }
  Write-Output "Verified store extension $($entry.name) $($entry.version)"
}
$expected = 'archive.wasm','seven-worker.cjs','THIRD-PARTY-NOTICES.txt','wasm_exec.cjs'
$actual = (Get-ChildItem -LiteralPath $decoder -File -Recurse).Name
if (Compare-Object $expected $actual) { throw "Unexpected decoder files in $decoder" }
$licenses = Get-Content -LiteralPath (Join-Path $decoder 'THIRD-PARTY-NOTICES.txt') -Raw
if ($licenses -notmatch 'github.com/bodgit/sevenzip@' -or $licenses -notmatch 'github.com/nwaples/rardecode/v2@' -or $licenses -match 'unrar restriction') {
  throw 'Unexpected archive decoder license inventory'
}
