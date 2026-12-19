param([int]$Port=12222)
$ErrorActionPreference='Stop'
Set-Location (Split-Path $PSScriptRoot)
$base=if($env:YARNPILOT_DATA_DIR){$env:YARNPILOT_DATA_DIR}else{Join-Path $HOME ".yarnpilot"}
$keys=Join-Path $base "keys"
New-Item -ItemType Directory -Path $keys -Force | Out-Null
$key=Join-Path $keys 'lab.id'
if(!(Test-Path -LiteralPath $key)){
  $pass=if($PSVersionTable.PSVersion.Major -lt 7){'""'}else{''}
  ssh-keygen.exe -q -t ed25519 -N $pass -C YarnPilotLab -f $key
  if($LASTEXITCODE){throw 'Could not create dedicated key'}
}
$pub=(wsl.exe --exec wslpath -u "$key.pub").Trim()
if($LASTEXITCODE){throw 'Missing public key'}
$hostKey=(wsl.exe --exec env SSH_PORT=$Port bash lab/client.sh $pub)
if($LASTEXITCODE -or $hostKey -notmatch '^ssh-ed25519 [A-Za-z0-9+/=]+ '){throw 'Lab client failed'}
$pin="[127.0.0.1]:$Port $hostKey"
$file=Join-Path $keys 'lab.hosts'
if((Test-Path -LiteralPath $file) -and (Get-Content $file -Raw).Trim() -ne $pin){throw 'Host key changed. Check the lab host identity before replacing lab.hosts.'}
Set-Content -Encoding ascii -LiteralPath $file -Value $pin
$local=Join-Path $base "local-client.json"
if(!(Test-Path -LiteralPath $local)){
 Set-Content -Encoding ascii -LiteralPath $local -Value '["wsl.exe","--exec","docker","exec","-i","-u","pilot","-e","HOME=/home/pilot","yp-lab-client","bash","-s"]'
}
ssh-keygen.exe -lf $file
Write-Output "SSH pilot@127.0.0.1 port $Port / key alias lab / HDFS /user/pilot/yarnpilot"
