# Run after building web/dist and server/target/yarnpilot.jar.
# Use an explicit list so local settings, logs, inputs and credentials stay outside the bundle.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$root = Split-Path -Parent $PSScriptRoot
$jar = Join-Path $PSScriptRoot 'target/yarnpilot.jar'
$source = [IO.Compression.ZipFile]::OpenRead($jar)
try {
    $reader = [IO.StreamReader]::new($source.GetEntry('META-INF/MANIFEST.MF').Open())
    try { $manifest = $reader.ReadToEnd() } finally { $reader.Dispose() }
    if ($manifest -notmatch '(?m)^Implementation-Version: ([0-9]+\.[0-9]+\.[0-9]+[a-zA-Z0-9.\-]*)\r?$') {
        throw 'No build version in manifest'
    }
    $version = $Matches[1]
    $pom = [xml](Get-Content -LiteralPath (Join-Path $PSScriptRoot 'pom.xml') -Raw -Encoding UTF8)
    $package = Get-Content -LiteralPath (Join-Path $root 'web/package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    $guide = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'QUICKSTART.md') -TotalCount 1 -Encoding UTF8
    if ($pom.project.version -cne $version -or $package.version -cne $version -or
        !$guide.StartsWith("# YarnPilot v$version ", [StringComparison]::Ordinal)) {
        throw 'Version mismatch between service, web project and quick start guide'
    }
    $entry = $source.GetEntry('BOOT-INF/classes/static/index.html')
    if (!$entry -or !$entry.Length) { throw 'Missing web interface' }
    $web = Join-Path $root 'web/dist/index.html'
    $stream = $entry.Open()
    try { $embedded = (Get-FileHash -InputStream $stream -Algorithm SHA256).Hash }
    finally { $stream.Dispose() }
    if ($embedded -ne (Get-FileHash -LiteralPath $web -Algorithm SHA256).Hash) {
        throw 'Embedded web interface differs from web/dist. Rebuild the JAR.'
    }
    $html = Get-Content -LiteralPath $web -Raw -Encoding UTF8
    if (!$html.Contains(('name="yarnpilot-version" content="{0}"' -f $version))) {
        throw 'Web version mismatch. Rebuild the web interface and the JAR.'
    }
} finally { $source.Dispose() }

$files = [ordered]@{
    'README.md' = 'server/QUICKSTART.md'
    'start-yarnpilot.cmd' = 'start-yarnpilot.cmd'
    'server/target/yarnpilot.jar' = 'server/target/yarnpilot.jar'
    'licenses/liquid-glass-LICENSE.txt' = 'web/src/vendor/liquid-glass/LICENSE.txt'
}
foreach ($name in @('geist-LICENSE.txt', 'geist-mono-LICENSE.txt', 'noto-sans-sc-LICENSE.txt')) {
    $files["licenses/$name"] = "docs/design/fonts/$name"
}
# Preserve the notices for bundled browser code without shipping dependency directories.
foreach ($name in @('echarts', 'zrender', 'i18next', 'lucide-react', 'react', 'react-dom', 'scheduler', 'tailwindcss')) {
    $files["licenses/$name-LICENSE.txt"] = "web/node_modules/$name/LICENSE"
}
$files['licenses/echarts-NOTICE.txt'] = 'web/node_modules/echarts/NOTICE'
$files['licenses/echarts-LICENSE-d3.txt'] = 'web/node_modules/echarts/licenses/LICENSE-d3'
$files['licenses/tslib-LICENSE.txt'] = 'web/node_modules/tslib/LICENSE.txt'
$files['licenses/tslib-CopyrightNotice.txt'] = 'web/node_modules/tslib/CopyrightNotice.txt'
foreach ($name in @('README.md', 'client.sh', 'cluster.sh', 'core-site.xml', 'daemons.sh', 'hbase.sh',
    'hbase-distributed.sh', 'check-topology.mjs', 'check-topology.test.mjs',
    'hdfs-site.xml', 'hive.sh', 'mapred-site.xml', 'setup-client.ps1', 'verify-jobs.ps1',
    'wordcount.sh', 'yarn-site.xml')) {
    $files["lab/$name"] = "lab/$name"
}
foreach ($path in $files.Values) {
    if (!(Test-Path -LiteralPath (Join-Path $root $path) -PathType Leaf)) { throw "Missing $path" }
}
$output = Join-Path $PSScriptRoot "target/YarnPilot-$version.zip"
if (Test-Path -LiteralPath $output) { throw "Archive already exists: $output" }
$zip = [IO.Compression.ZipFile]::Open($output, [IO.Compression.ZipArchiveMode]::Create)
try {
    foreach ($file in $files.GetEnumerator()) {
        $path = Join-Path $root $file.Value
        [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $path, $file.Key) | Out-Null
    }
} finally { $zip.Dispose() }
$digest = Get-FileHash -Algorithm SHA256 -LiteralPath $output
$digest.Hash.ToLowerInvariant() + '  ' + [IO.Path]::GetFileName($output) |
    Set-Content -LiteralPath "$output.sha256" -Encoding ascii
$digest
