param(
  [Parameter(Mandatory)]
  [ValidatePattern('^[a-p]{32}$')]
  [string] $ExtensionId
)
$ErrorActionPreference='Stop'
$node=(Get-Command node.exe -ErrorAction Stop).Source
$agy=Join-Path $env:LOCALAPPDATA 'agy/bin/agy.exe'
if (!(Test-Path -LiteralPath $agy -PathType Leaf)) { throw 'Install and sign in to the Antigravity CLI first.' }
$root=Join-Path $env:LOCALAPPDATA 'JobFinder/DesktopDrafts'
$null=New-Item -ItemType Directory -Force -Path (Join-Path $root 'Workspace')
$hostFile=Join-Path $root 'antigravity-host.cjs'
$launcher=Join-Path $root 'antigravity-host.cmd'
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'antigravity-host.cjs') -Destination $hostFile -Force
[IO.File]::WriteAllText($launcher,('@echo off'+"`r`n"+'"'+$node+'" "'+$hostFile+'" %*'+"`r`n"),[Text.Encoding]::ASCII)
$manifest=Join-Path $root 'host.json'
$object=@{name='com.jobfinder.antigravity';description='Draft professional answers in the installed Antigravity CLI';path=$launcher;type='stdio';allowed_origins=@("chrome-extension://$ExtensionId/")}
[IO.File]::WriteAllText($manifest,($object|ConvertTo-Json -Compress),[Text.UTF8Encoding]::new($false))
$key='HKCU:\Software\BraveSoftware\Brave-Browser\NativeMessagingHosts\com.jobfinder.antigravity'
$null=New-Item -Path $key -Force
Set-Item -Path $key -Value $manifest
Write-Output 'JobFinder desktop drafting host registered for this Brave extension.'
