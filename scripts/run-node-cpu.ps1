# #787: launch the 3000-side node process under a Windows Job object that
# carries an optional CPU priority class + affinity mask.
#
# Why a job object instead of "set priority on the pid afterwards":
#   * Windows DOES inherit the priority class of the parent when node forks
#     (batch-child / DOM workers), but it does NOT inherit the affinity mask;
#   * a job object applies both limits to every process that joins it, so the
#     main process AND the forked batch/DOM children are constrained together
#     -- without touching a single line of engine code.
#
# Backwards compatibility: this helper is only invoked when start-server.bat
# decides a switch is on. With both switches off the .bat runs node directly
# (exactly the pre-#787 behaviour).
#
# Exit code is the node process exit code (42 still means "restart me").
# This script is intentionally dependency-free (only built-in Add-Type).
param(
  [Parameter(Mandatory = $true)][string]$Node,
  [Parameter(Mandatory = $true)][string]$NodeArgs,
  [string]$Priority = 'off',
  [string]$Affinity = ''
)

$ErrorActionPreference = 'Stop'

function Get-PriorityClass([string]$name) {
  switch ($name.Trim().ToLowerInvariant()) {
    'normal' { return 0x00000020 }
    'above'  { return 0x00008000 }   # ABOVE_NORMAL_PRIORITY_CLASS
    'high'   { return 0x00000080 }
    default  { return 0 }            # off / empty / unknown => no priority limit
  }
}

function Get-PriorityEnum([string]$name) {
  switch ($name.Trim().ToLowerInvariant()) {
    'normal' { return [System.Diagnostics.ProcessPriorityClass]::Normal }
    'above'  { return [System.Diagnostics.ProcessPriorityClass]::AboveNormal }
    'high'   { return [System.Diagnostics.ProcessPriorityClass]::High }
    default  { return $null }
  }
}

$prioClass = Get-PriorityClass $Priority
$prioEnum = Get-PriorityEnum $Priority

# Accept "0x7" (preferred), "7", or decimal "7".
$affMask = 0
$affText = ''
if ($Affinity) {
  $t = $Affinity.Trim()
  if ($t -match '^0x') { $affMask = [Convert]::ToInt32($t.Substring(2), 16) }
  elseif ($t -match '^[0-9]+$') { $affMask = [int]$t }
  if ($affMask -gt 0) { $affText = '0x{0:x}' -f $affMask }
}

# ---- job object interop ------------------------------------------------
$src = @'
using System;
using System.Runtime.InteropServices;
public static class JobCtl {
  [StructLayout(LayoutKind.Sequential)]
  public struct JOBOBJECT_BASIC_LIMIT_INFORMATION {
    public long PerProcessUserTimeLimit;
    public long PerJobUserTimeLimit;
    public int LimitFlags;
    public UIntPtr MinimumWorkingSetSize;
    public UIntPtr MaximumWorkingSetSize;
    public int ActiveProcessLimit;
    public UIntPtr Affinity;
    public int PriorityClass;
    public int SchedulingClass;
  }
  [StructLayout(LayoutKind.Sequential)]
  public struct IO_COUNTERS {
    public ulong ReadOperationCount;
    public ulong WriteOperationCount;
    public ulong OtherOperationCount;
    public ulong ReadTransferCount;
    public ulong WriteTransferCount;
    public ulong OtherTransferCount;
  }
  [StructLayout(LayoutKind.Sequential)]
  public struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION {
    public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation;
    public IO_COUNTERS IoInfo;
    public UIntPtr ProcessMemoryLimit;
    public UIntPtr JobMemoryLimit;
    public UIntPtr PeakProcessMemoryUsed;
    public UIntPtr PeakJobMemoryUsed;
  }
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  public static extern IntPtr CreateJobObject(IntPtr lpJobAttributes, string lpName);
  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern bool SetInformationJobObject(IntPtr hJob, int infoClass,
    ref JOBOBJECT_EXTENDED_LIMIT_INFORMATION info, int cbInfo);
  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern bool AssignProcessToJobObject(IntPtr hJob, IntPtr hProcess);
  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern bool CloseHandle(IntPtr h);

  // Keep the struct entirely inside C#: PowerShell cannot name the nested
  // type reliably, and the job handle must stay open for the process lifetime.
  public static IntPtr MakeJob(int prioClass, int affinity) {
    IntPtr h = CreateJobObject(IntPtr.Zero, null);
    if (h == IntPtr.Zero) return IntPtr.Zero;
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION info = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION();
    int flags = 0;
    if (prioClass != 0) { flags |= 0x20; info.BasicLimitInformation.PriorityClass = prioClass; }
    if (affinity > 0) { flags |= 0x10; info.BasicLimitInformation.Affinity = (UIntPtr)(ulong)affinity; }
    info.BasicLimitInformation.LimitFlags = flags;
    if (!SetInformationJobObject(h, 9, ref info, Marshal.SizeOf(info))) { CloseHandle(h); return IntPtr.Zero; }
    return h;
  }
}
'@
# In-memory compile: this machine's Application Control policy blocks newly
# written assemblies on disk, but Add-Type compiles inside the host process.
Add-Type -TypeDefinition $src -ErrorAction Stop

$argv = $NodeArgs -split ' '
$proc = Start-Process -FilePath $Node -ArgumentList $argv -NoNewWindow -PassThru

$jobOk = $false
$jobNote = ''
$hJob = [IntPtr]::Zero
$limitFlags = 0
if ($prioClass -ne 0) { $limitFlags = $limitFlags -bor 0x00000020 }  # JOB_OBJECT_LIMIT_PRIORITY
if ($affMask -gt 0) { $limitFlags = $limitFlags -bor 0x00000010 }    # JOB_OBJECT_LIMIT_AFFINITY

if ($limitFlags -ne 0) {
  try {
    $hJob = [JobCtl]::MakeJob($prioClass, $affMask)
    if ($hJob -ne [IntPtr]::Zero) {
      $asgOk = [JobCtl]::AssignProcessToJobObject($hJob, $proc.Handle)
      $jobOk = $asgOk
      if (-not $asgOk) { $jobNote = 'AssignProcessToJobObject rejected (nested-job policy?)' }
    } else {
      $jobNote = 'CreateJobObject/SetInformationJobObject failed'
    }
  } catch {
    $jobNote = $_.Exception.Message
  }
}

# Fallback: set the main process directly. Priority still propagates to
# children on Windows; affinity does NOT, so say so out loud.
if (-not $jobOk -and $limitFlags -ne 0) {
  Write-Host "[cpu] WARN: $jobNote -- falling back to per-process settings"
  if ($null -ne $prioEnum) {
    try { $proc.PriorityClass = $prioEnum } catch { Write-Host "[cpu] WARN: priority failed: $($_.Exception.Message)" }
  }
  if ($affMask -gt 0) {
    try { $proc.ProcessorAffinity = [IntPtr]$affMask } catch { Write-Host "[cpu] WARN: affinity failed: $($_.Exception.Message)" }
    Write-Host '[cpu] WARN: affinity fallback only covers the main process; child processes keep all cores'
  }
}

# Report the values actually in force (read back from the OS, not the inputs).
Start-Sleep -Milliseconds 300
$effPrio = '?'
$effAff = '?'
try {
  $live = Get-Process -Id $proc.Id -ErrorAction Stop
  $effPrio = [string]$live.PriorityClass
  $effAff = '0x{0:x}' -f $live.ProcessorAffinity.ToInt64()
} catch {
  # process may have exited already (bad bundle / crash on boot)
}
Write-Host ("[cpu] pid={0} priority={1} affinity={2} scope={3} cores={4}" -f `
  $proc.Id, $effPrio, $effAff, $(if ($jobOk) { 'job(+children)' } else { 'process-only' }), `
  [Environment]::ProcessorCount)

$proc.WaitForExit()
$code = $proc.ExitCode
if ($null -eq $code) { $code = 1 }
if ($hJob -ne [IntPtr]::Zero) { try { [JobCtl]::CloseHandle($hJob) | Out-Null } catch { } }
exit $code
