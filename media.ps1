# Reports what Spotify is playing, and passes on commands, through the media
# controls built into Windows (the ones behind the volume flyout). media.js runs
# this: one JSON object per line out, one command per line in.
$ErrorActionPreference = 'Stop'
$out = New-Object IO.StreamWriter ([Console]::OpenStandardOutput()), (New-Object Text.UTF8Encoding $false)
$out.AutoFlush = $true
function Send($message) { $out.WriteLine((ConvertTo-Json $message -Compress)) }

Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.IRandomAccessStreamWithContentType, Windows.Storage.Streams, ContentType = WindowsRuntime]
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and
  $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
} | Select-Object -First 1

function Wait-For($operation, $type) {
  $task = $asTask.MakeGenericMethod($type).Invoke($null, @($operation))
  if (-not $task.Wait(4000)) { throw 'Windows did not answer in time' }
  $task.Result
}

# PowerShell cannot call this one directly on a Windows stream.
$asStream = [System.IO.WindowsRuntimeStreamExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsStreamForRead' -and $_.GetParameters().Count -eq 1
} | Select-Object -First 1

function Read-Cover($thumbnail) {
  if (-not $thumbnail) { return $null }
  $source = Wait-For ($thumbnail.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType])
  $stream = $asStream.Invoke($null, @($source))
  $copy = New-Object IO.MemoryStream
  try { $stream.CopyTo($copy); [Convert]::ToBase64String($copy.ToArray()) }
  finally { $stream.Dispose(); $copy.Dispose() }
}

$managerType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]
$propertiesType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties]
$manager = Wait-For ($managerType::RequestAsync()) $managerType
$epoch = [DateTimeOffset]::new(1970, 1, 1, 0, 0, 0, [TimeSpan]::Zero)

function Find-Session {
  $manager.GetSessions() | Where-Object { $_.SourceAppUserModelId -like '*Spotify*' } | Select-Object -First 1
}

$input_ = New-Object IO.StreamReader ([Console]::OpenStandardInput())
$pending = $input_.ReadLineAsync()
$sent = ''
$song = ''
$cover = ''
$coverSong = ''
$coverChecks = @()
$lastLook = [DateTime]::MinValue

$session = $null

while ($true) {
  if ($pending.IsCompleted) {
    $line = $pending.Result
    if ($null -eq $line) { exit } # the overlay has closed
    $pending = $input_.ReadLineAsync()
    $id, $action, $value = $line -split ' '
    $ok = $false
    try {
      if ($session) {
        $operation = switch ($action) {
          'play' { $session.TryPlayAsync() }
          'pause' { $session.TryPauseAsync() }
          'next' { $session.TrySkipNextAsync() }
          'previous' { $session.TrySkipPreviousAsync() }
          'seek' { $session.TryChangePlaybackPositionAsync([int64]$value * 10000) }
        }
        $ok = Wait-For $operation ([bool])
      }
    } catch { $ok = $false }
    Send @{ type = 'done'; id = [int]$id; ok = [bool]$ok; running = [bool]$session }
    $lastLook = [DateTime]::MinValue
  }

  if (([DateTime]::UtcNow - $lastLook).TotalMilliseconds -ge 250) {
    $lastLook = [DateTime]::UtcNow
    try {
      $session = Find-Session
      $state = @{ type = 'state'; running = $false }
      if ($session) {
        $p = Wait-For ($session.TryGetMediaPropertiesAsync()) $propertiesType
        $t = $session.GetTimelineProperties()
        $state = @{
          type = 'state'; running = $true
          title = [string]$p.Title; artist = [string]$p.Artist; album = [string]$p.AlbumTitle
          playing = ([string]$session.GetPlaybackInfo().PlaybackStatus -eq 'Playing')
          position = [int64]$t.Position.TotalMilliseconds
          duration = [int64]($t.EndTime - $t.StartTime).TotalMilliseconds
          updated = [int64]($t.LastUpdatedTime - $epoch).TotalMilliseconds
        }
      }
      $text = ConvertTo-Json $state -Compress
      if ($text -ne $sent) { $sent = $text; $out.WriteLine($text) }

      # The cover can arrive a moment after the title, so look again shortly.
      $now = if ($state.running) { $state.title + '|' + $state.artist + '|' + $state.album } else { '' }
      if ($now -ne $song) {
        $song = $now
        $coverChecks = @(0, 700, 2000, 5000 | ForEach-Object { [DateTime]::UtcNow.AddMilliseconds($_) })
      }
      if ($state.running -and $coverChecks.Count -and [DateTime]::UtcNow -ge $coverChecks[0]) {
        $coverChecks = @($coverChecks | Select-Object -Skip 1)
        $data = try { Read-Cover $p.Thumbnail } catch { $null }
        if ($data -and ($data -ne $cover -or $coverSong -ne $song)) { $cover = $data; $coverSong = $song; Send @{ type = 'cover'; song = $song; data = $data } }
      }
    } catch { } # Spotify closed or changed songs mid-read; the next look sorts it out
  }
  Start-Sleep -Milliseconds 60
}
