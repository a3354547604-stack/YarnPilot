param(
    [string]$BaseUrl="http://127.0.0.1:8080",
    [ValidateSet("ssh","local")][string]$Mode="ssh",
    [string]$Queue="default",
    [switch]$Prepare,
    [string]$RunSet="RC1"
)
# Explicit integration test. Requires an isolated, enabled YarnPilot workspace.
$ErrorActionPreference="Stop"
$headers=@{'X-YarnPilot'='1'}
function Invoke-JobApi([string]$Path, $Body=$null){
    $request=@{
        Uri="$BaseUrl/api/v1/work$Path"
        TimeoutSec=80
        Headers=$headers
        ContentType="application/json"
    }
    if($null -ne $Body){
        $request.Method="POST"
        $request.Body=[Text.Encoding]::UTF8.GetBytes(($Body|ConvertTo-Json -Compress))
    }
    Invoke-RestMethod @request
}
$binding=Invoke-JobApi /client
if(!$binding.ready -or $binding.target.mode -ne $Mode){throw 'Check the selected job client before testing'}
$headers['X-YarnPilot-Client']=$binding.checked
if($Prepare){
    $samples=@{
        words="blue blue`ngreen`n"
        search="USB-cable 14!`nusb hub`n"
        logs="09:00:00 200 /home`nbroken`n09:30:04 404 /special`n"
        orders="A,2026-01-01,Books,99`nB,2026-01-01,Books,1`nC,2026-01-02,Books,5.0`nD,2026-01-02,Audio,-2`nE,2026-01-02,Audio,90,extra`nF,2026-01-02,Food,250`n"
    }
    foreach($kind in $samples.Keys){
        $content=[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($samples[$kind]))
        $d=Invoke-JobApi /data @{name="$RunSet-$kind.txt";kind=$kind;content=$content}
        if(!$d.id){throw 'Missing published input'}
    }
}
$files=Invoke-JobApi /data
$tasks=[ordered]@{wordcount="words";keywords="search";access="logs";sales="orders";daily="orders"}
foreach($task in $tasks.Keys){
    $kind=$tasks[$task]
    $inputFile=$files | Where-Object name -eq "$RunSet-$kind.txt" |Select-Object -First 1
    if(!$inputFile){throw "Missing $RunSet-$kind.txt. Use -Prepare on the first pass."}
    $review=Invoke-JobApi /reviews @{template=$task;name="$RunSet · $task";queue=$Queue;input=$inputFile.id}
    if($review.binding.checked -ne $binding.checked -or $review.data.sha -ne $inputFile.sha){throw 'Target or input changed'}
    $id=$review.id
    $job=Invoke-JobApi "/runs/$id" @{}
    $duplicate=Invoke-JobApi "/runs/$id" @{}
    if($job.plan.id -ne $duplicate.plan.id){throw 'Non-idempotent confirmation'}
    for($i=0;$i -lt 100;$i++){
        Start-Sleep -Seconds 2
        $history=Invoke-JobApi /runs
        $job=$history | Where-Object {$_.plan.id -eq $id}
        if($job.ended){break}
    }
    $other=$history |Where-Object {$_.plan.draft.template -eq $task -and $_.plan.data.id -eq $inputFile.id -and $_.state -eq "SUCCEEDED" -and $_.plan.binding.target.mode -ne $Mode} |Select-Object -First 1
    $minApps=if($task -eq 'daily'){2}else{1}
    if($job.state -ne 'SUCCEEDED' -or $job.apps.Count -lt $minApps){throw "Check $id $($job.state) $($job.issue)"}
    if(!$Prepare -and !$other){throw 'Missing matching reference'}
    if($other -and ($job.output -join '|') -cne ($other.output -join '|')){throw 'Outputs differ'}
    "$Mode $task $id $($job.apps.id -join ',') $($job.output -join '; ')"
}
