# Drives ever-co/works#3885's update flow on Windows. Test-only; see test-desktop-update-windows.yml.
param(
	[Parameter(Mandatory)] [string] $DesktopDir,
	[Parameter(Mandatory)] [string] $Out
)
$ErrorActionPreference = 'Stop'
New-Item -ItemType Directory -Force -Path $Out | Out-Null
$DesktopDir = (Resolve-Path $DesktopDir).Path

Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Windows.Forms, System.Drawing
Add-Type @'
using System; using System.Runtime.InteropServices;
public static class TestMouse {
	[DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
	[DllImport("user32.dll")] static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extra);
	public static void RightClick(int x, int y) { SetCursorPos(x, y); mouse_event(0x0008, 0, 0, 0, UIntPtr.Zero); mouse_event(0x0010, 0, 0, 0, UIntPtr.Zero); }
	public static void LeftClick(int x, int y) { SetCursorPos(x, y); mouse_event(0x0002, 0, 0, 0, UIntPtr.Zero); mouse_event(0x0004, 0, 0, 0, UIntPtr.Zero); }
}
'@
$AE = [System.Windows.Automation.AutomationElement]
$Results = [System.Collections.Generic.List[string]]::new()

function Note([string] $line) { Write-Host $line; $Results.Add($line) }

function Save-Screen([string] $name) {
	$b = [System.Windows.Forms.SystemInformation]::VirtualScreen
	$bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
	$g = [System.Drawing.Graphics]::FromImage($bmp)
	$g.CopyFromScreen($b.Left, $b.Top, 0, 0, $bmp.Size)
	$bmp.Save((Join-Path $Out "$name.png"), [System.Drawing.Imaging.ImageFormat]::Png)
	$g.Dispose(); $bmp.Dispose()
	Write-Host "screenshot: $name.png"
}

# First element of the given control type whose name matches the wildcard pattern, anywhere on the desktop.
function Find-Element([string] $pattern, [System.Windows.Automation.ControlType] $type, [int] $timeoutSec, [string] $exclude = "") {
	$cond = New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, $type)
	$deadline = (Get-Date).AddSeconds($timeoutSec)
	do {
		foreach ($el in $AE::RootElement.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond)) {
			try { $n = $el.Current.Name; if ($n -like $pattern -and -not ($exclude -and $n -like $exclude)) { return $el } } catch { }
		}
		Start-Sleep -Seconds 2
	} while ((Get-Date) -lt $deadline)
	return $null
}

# A message box (#32770) whose title matches the pattern; the class tells it apart from the main window, which has the
# same title.
function Find-Window([string] $pattern, [int] $timeoutSec) {
	$cond = New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, [System.Windows.Automation.ControlType]::Window)
	$deadline = (Get-Date).AddSeconds($timeoutSec)
	do {
		# The message box is owned by the main window, so UI Automation lists it under that window, not at the top level.
		foreach ($el in $AE::RootElement.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond)) {
			try { if ($el.Current.Name -like $pattern -and $el.Current.ClassName -eq '#32770') { return $el } } catch { }
		}
		Start-Sleep -Seconds 2
	} while ((Get-Date) -lt $deadline)
	return $null
}

# Picks one of a message box's choices. Electron draws them as command links (CCCommandLink), which UI Automation
# lists as panes: invoke one if it supports that, otherwise click its centre with the mouse.
function Choose($dialog, [string] $choice) {
	$cond = New-Object System.Windows.Automation.PropertyCondition($AE::NameProperty, $choice)
	$link = $dialog.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $cond)
	if (-not $link) { throw "no '$choice' choice in the dialog" }
	$invoke = $null
	if ($link.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref] $invoke)) {
		$invoke.Invoke()
		return 'invoked'
	}
	$c = Center $link
	[TestMouse]::LeftClick($c[0], $c[1])
	return "mouse click at $($c[0]),$($c[1])"
}

# What UI Automation sees, for when an element cannot be found.
function Dump-Tree($root, [string] $name) {
	$lines = foreach ($el in $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)) {
		try { '{0} | {1} | {2}' -f $el.Current.ControlType.ProgrammaticName, $el.Current.Name, $el.Current.ClassName } catch { }
	}
	$lines | Out-File (Join-Path $Out "uia-$name.txt")
}

function Invoke-Element($el) {
	$el.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
}

function Center($el) {
	$r = $el.Current.BoundingRectangle
	return @([int]($r.X + $r.Width / 2), [int]($r.Y + $r.Height / 2))
}

function Find-InstalledExe {
	foreach ($root in @("$env:LOCALAPPDATA\Programs", $env:ProgramFiles)) {
		$hit = Get-ChildItem $root -Recurse -Depth 2 -Filter 'Ever Works Desktop.exe' -ErrorAction SilentlyContinue | Select-Object -First 1
		if ($hit) { return $hit.FullName }
	}
	return $null
}

# The installer removes the old files before it writes the new ones, so the exe can be missing for a moment.
function Installed-Version([string] $exe) {
	if (-not (Test-Path $exe)) { return '(not present)' }
	try { return (Get-Item $exe).VersionInfo.ProductVersion } catch { return '(unreadable)' }
}

function App-Processes([string] $exe) { @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $exe }) }

function Wait-Until([scriptblock] $condition, [int] $timeoutSec) {
	$deadline = (Get-Date).AddSeconds($timeoutSec)
	do { if (& $condition) { return $true }; Start-Sleep -Seconds 3 } while ((Get-Date) -lt $deadline)
	return $false
}

function Serve-Version([string] $version) {
	# Older installers stay (the server may still hold one open); only latest.yml decides what the feed offers.
	$release = Join-Path $DesktopDir "release-$version"
	Get-ChildItem $release -File | Where-Object { $_.Name -like '*.exe' -or $_.Name -like '*.blockmap' } |
		Copy-Item -Destination $serve -Force
	foreach ($try in 1..10) {
		try { Copy-Item (Join-Path $release 'latest.yml') -Destination $serve -Force; break }
		catch { if ($try -eq 10) { throw }; Start-Sleep -Seconds 1 }
	}
	# Every version's blockmap, as a release history would have it, so the differential download has the old one.
	Get-ChildItem $DesktopDir -Directory -Filter 'release-*' | ForEach-Object { Get-ChildItem $_.FullName -Filter '*.exe.blockmap' } |
		Copy-Item -Destination $serve -Force
	Note "update feed now serves $version"
}

$failed = $false
try {
	# --- Local update feed -------------------------------------------------------------------------------------------
	$serve = Join-Path $env:RUNNER_TEMP 'feed'
	New-Item -ItemType Directory -Force -Path $serve | Out-Null
	Serve-Version '0.0.2'
	Get-Content (Join-Path $serve 'latest.yml') | Out-File (Join-Path $Out 'feed-latest-0.0.2.yml')
	$server = Start-Process python -ArgumentList '-m', 'http.server', '8765', '--bind', '127.0.0.1', '--directory', $serve `
		-RedirectStandardError (Join-Path $Out 'feed-server.log') -RedirectStandardOutput (Join-Path $Out 'feed-server.out.log') -PassThru -WindowStyle Hidden

	# --- Install 0.0.1 -----------------------------------------------------------------------------------------------
	$installer = Get-ChildItem (Join-Path $DesktopDir 'release-0.0.1') -Filter '*.exe' | Select-Object -First 1
	Note "installing $($installer.Name) silently (/S)"
	Start-Process $installer.FullName -ArgumentList '/S' -Wait
	$exe = Find-InstalledExe
	if (-not $exe) { throw 'installed Ever Works Desktop.exe not found' }
	Note "installed: $exe, version $(Installed-Version $exe)"
	Get-Content (Join-Path (Split-Path $exe) 'resources\app-update.yml') | Out-File (Join-Path $Out 'installed-app-update.yml')

	# --- Path 1: Restart now (0.0.1 -> 0.0.2) ------------------------------------------------------------------------
	Start-Process $exe -RedirectStandardOutput (Join-Path $Out 'app-0.0.1.log') -RedirectStandardError (Join-Path $Out 'app-0.0.1.err.log') | Out-Null
	$dialog = Find-Window 'Ever Works Desktop' 300
	if (-not $dialog) { Save-Screen '01-no-dialog'; Dump-Tree $AE::RootElement '01-desktop'; throw 'no update dialog within 5 minutes of launching 0.0.1' }
	Dump-Tree $dialog '01-dialog'
	Note 'update dialog for 0.0.2 shown'
	Save-Screen '01-dialog-0.0.2-ready'

	# The relaunched 0.0.2 checks at once, so the feed moves on to 0.0.3 before the click.
	Serve-Version '0.0.3'
	$how = Choose $dialog 'Restart now'
	Note "chose ""Restart now"" ($how)"
	if (-not (Wait-Until { (Installed-Version $exe) -like '0.0.2*' } 240)) { Save-Screen '02-not-updated'; throw "installed version is still $(Installed-Version $exe) 4 minutes after Restart now" }
	Note "installed version after Restart now: $(Installed-Version $exe)"
	if (-not (Wait-Until { (App-Processes $exe).Count -gt 0 } 120)) { throw 'the app did not start again after the update' }
	Note "app relaunched after the update (pids $((App-Processes $exe).Id -join ','))"
	Start-Sleep -Seconds 10
	Save-Screen '02-relaunched-0.0.2'
	Note 'PATH 1 (Restart now): PASS'
} catch {
	Note "PATH 1 (Restart now): FAIL - $($_.Exception.Message)"
	$failed = $true
}

if (-not $failed) {
	try {
		# --- Path 2: Later, then Quit from the tray (0.0.2 -> 0.0.3 on quit) -----------------------------------------
		$dialog = Find-Window 'Ever Works Desktop' 300
		if (-not $dialog) { Save-Screen '03-no-dialog'; Dump-Tree $AE::RootElement '03-desktop'; throw 'no update dialog for 0.0.3 within 5 minutes' }
		Note 'update dialog for 0.0.3 shown'
		Save-Screen '03-dialog-0.0.3-ready'
		$how = Choose $dialog 'Later'
		Note "chose ""Later"" ($how)"
		Start-Sleep -Seconds 3

		# Windows 11 hides new tray icons behind the "Show Hidden Icons" chevron. Promote this app's icon to the taskbar
		# (the per-app "show icon" switch Settings writes), then fall back to opening the chevron once.
		$promoted = @(Get-ChildItem 'HKCU:\Control Panel\NotifyIconSettings' -ErrorAction SilentlyContinue |
			Where-Object { (Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue).ExecutablePath -like '*Ever Works Desktop.exe' })
		foreach ($key in $promoted) { Set-ItemProperty $key.PSPath -Name IsPromoted -Value 1 -Type DWord }
		Note "tray icon settings promoted: $($promoted.Count)"
		$icon = Find-Element 'Ever Works Desktop*' ([System.Windows.Automation.ControlType]::Button) 15 '*running window*'
		if (-not $icon) {
			$chevron = Find-Element 'Show hidden icons*' ([System.Windows.Automation.ControlType]::Button) 10
			if ($chevron) { $c = Center $chevron; [TestMouse]::LeftClick($c[0], $c[1]); Start-Sleep -Seconds 3 }
			Save-Screen '04-overflow-open'
			Dump-Tree $AE::RootElement '04-after-chevron'
			$icon = Find-Element 'Ever Works Desktop*' ([System.Windows.Automation.ControlType]::Button) 15 '*running window*'
		}
		if (-not $icon) { Save-Screen '04-no-tray-icon'; throw 'tray icon not found, on the taskbar or in the overflow' }
		Note "tray icon: '$($icon.Current.Name)' ($($icon.Current.ClassName))"
		$c = Center $icon
		[TestMouse]::RightClick($c[0], $c[1])
		$quit = Find-Element 'Quit' ([System.Windows.Automation.ControlType]::MenuItem) 10
		if (-not $quit) { Save-Screen '04-no-tray-menu'; Dump-Tree $AE::RootElement '04-desktop'; throw 'the tray icon opened no menu with Quit' }
		$menuItem = Find-Element 'Restart to update to v*' ([System.Windows.Automation.ControlType]::MenuItem) 5
		Note "tray menu shows: $(if ($menuItem) { $menuItem.Current.Name } else { '(no restart item)' })"
		Save-Screen '04-tray-menu'
		Invoke-Element $quit
		Note 'clicked tray "Quit"'

		if (-not (Wait-Until { (Installed-Version $exe) -like '0.0.3*' } 240)) { Save-Screen '05-not-updated'; throw "installed version is still $(Installed-Version $exe) 4 minutes after Quit" }
		Note "installed version after Quit: $(Installed-Version $exe)"
		Start-Sleep -Seconds 10
		Note "app processes running after the install-on-quit: $((App-Processes $exe).Count) (expected 0: no relaunch on quit)"
		Save-Screen '05-after-quit-0.0.3'
		Note 'PATH 2 (install on quit): PASS'
	} catch {
		Note "PATH 2 (install on quit): FAIL - $($_.Exception.Message)"
		$failed = $true
	}
}

if ($server) { Stop-Process -Id $server.Id -ErrorAction SilentlyContinue }
Get-ChildItem $env:LOCALAPPDATA -Directory -Filter '*updater*' -ErrorAction SilentlyContinue | ForEach-Object { Note "updater cache dir: $($_.FullName)" }
$Results | Out-File (Join-Path $Out 'results.txt')
if ($env:GITHUB_STEP_SUMMARY) { ('```', ($Results -join "`n"), '```') | Out-File $env:GITHUB_STEP_SUMMARY -Append }
if ($failed) { exit 1 }
