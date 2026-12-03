param(
    [Parameter(Mandatory = $true, Position = 0)]
    [ValidateSet('zh-CN', 'en-US')] [string] $Language,
    [Parameter(Mandatory = $true, Position = 1)] [string] $TextFile,
    [Parameter(Mandatory = $true, Position = 2)] [string] $Output
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
try {
    $voice = $synth.GetInstalledVoices() | Where-Object {
        $_.Enabled -and $_.VoiceInfo.Culture.Name -eq $Language
    } | Select-Object -First 1
    if ($null -eq $voice) { throw "No enabled Windows desktop speech voice was found for $Language." }
    $synth.SelectVoice($voice.VoiceInfo.Name)
    $strictUtf8 = New-Object System.Text.UTF8Encoding($false, $true)
    $text = [System.IO.File]::ReadAllText($TextFile, $strictUtf8)
    if ([string]::IsNullOrWhiteSpace($text)) { throw 'Narration is empty.' }
    $synth.SetOutputToWaveFile($Output)
    $synth.Speak($text)
    $synth.SetOutputToNull()
} finally {
    $synth.Dispose()
}
