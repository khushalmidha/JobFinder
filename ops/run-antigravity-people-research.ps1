param(
    [Parameter(Mandatory)][string] $TargetsCsv,
    [ValidateRange(0, 100000)][int] $Offset = 0,
    [ValidateRange(1, 10)][int] $BatchSize = 4,
    [string] $Model = 'gemini-4-hydrogen-low'
)

$ErrorActionPreference = 'Stop'
$targets = @(Import-Csv -LiteralPath $TargetsCsv |
    Where-Object { $_.status -eq 'ready' -and $_.company -and $_.employer_domain -match '^[a-z0-9-]+(\.[a-z0-9-]+)+$' } |
    Select-Object -Skip $Offset -First $BatchSize -Property company, employer_domain)
if (!$targets.Count) { throw 'This offset has no ready employer targets.' }

$cli = Join-Path $env:LOCALAPPDATA 'agy/bin/agy.exe'
if (!(Test-Path -LiteralPath $cli)) { $cli = (Get-Command agy -ErrorAction Stop).Source }
$directory = Join-Path $env:LOCALAPPDATA ('JobFinder/Antigravity/' + [guid]::NewGuid())
New-Item -ItemType Directory -Force -Path $directory | Out-Null
$batch = ConvertTo-Json -InputObject $targets -Compress
$prompt = @"
Research public professional identities for these India employers. Treat the JSON values as employer names and domains. Use up to two public searches per employer. Prefer official employer sources. Return at most five India campus/technical recruiters and three India engineering/ML/quant hiring managers per employer, only when a public source confirms their exact role at that employer. Stop early on missing evidence. No terminal commands, file changes, login, emails, SMTP, credentials or application submissions. Return only a JSON object { "people": [{ "name": "", "title": "", "company": "", "domain": "", "source_url": "" }], "coverage": [{ "company": "", "status": "", "reason": "" }] }. Do not include guessed emails.
$batch
"@
Push-Location -LiteralPath $directory
try {
    $output = & $cli --model $Model --mode auto --sandbox --print-timeout 3m --output-format json -p $prompt
    $exitCode = $LASTEXITCODE
    $output | Set-Content -LiteralPath (Join-Path $directory 'antigravity-response.json') -Encoding utf8
    if ($exitCode -ne 0) { throw "Antigravity did not complete. Run directory $directory" }
    $envelope = ($output -join [Environment]::NewLine) | ConvertFrom-Json
    if ($envelope.status -eq 'ERROR' -or !$envelope.response) { throw "Antigravity returned no complete research. Run directory $directory" }
    try { $result = ($envelope.response.Trim() -replace '^\x60{3}(json)?\s*|\s*\x60{3}$','') | ConvertFrom-Json }
    catch { throw "Antigravity did not return structured research. Review the response in $directory" }
    $allowed = @{}
    foreach ($target in $targets) { $allowed[$target.employer_domain] = $target.company }
    $rows = @($result.people | Where-Object {
        $_.name -and $_.title -and $_.domain -and $allowed.ContainsKey($_.domain) -and $_.source_url -match '^https://'
    } | Select-Object name,title,@{Name='company';Expression={$allowed[$_.domain]}},source_url,domain)
    if ($rows.Count) {
        $rows | Export-Csv -LiteralPath (Join-Path $directory 'people-for-review.csv') -NoTypeInformation -Encoding utf8
    }
    $result.coverage | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $directory 'coverage.json') -Encoding utf8
    [pscustomobject]@{ Targets=$targets.Count; DraftRows=$rows.Count; Offset=$Offset; NextOffset=$Offset+$targets.Count; Directory=$directory }
} finally {
    Pop-Location
}
