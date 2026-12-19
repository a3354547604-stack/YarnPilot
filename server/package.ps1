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
    $entry = $source.GetEntry('BOOT-INF/classes/static/index.html')
    if (!$entry -or !$entry.Length) { throw 'Missing web interface' }
} finally { $source.Dispose() }

$files = [ordered]@{
    'README.md' = 'server/QUICKSTART.md'
    'start-yarnpilot.cmd' = 'start-yarnpilot.cmd'
    'server/target/yarnpilot.jar' = 'server/target/yarnpilot.jar'
}
foreach ($name in @('README.md', 'client.sh', 'cluster.sh', 'core-site.xml', 'daemons.sh', 'hbase.sh',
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
Get-FileHash -Algorithm SHA256 -LiteralPath $output
