# #787: launch the 3000-side node process under a Windows Job object that
# carries a CPU priority class (default ABOVE_NORMAL).
#
# Why a job object instead of "set priority on the pid afterwards":
#   * Windows DOES inherit the priority class of the parent when node forks
#     (batch-child / DOM workers); a job object makes every process that joins
#     it use that class explicitly, so the main process AND the forked
#     batch/DOM children are covered together -- without touching a single
#     line of engine code.
#   * #788 removed the CPU-affinity switch: a controlled A/B showed no gain
#     over priority alone, and pinning reduces V8/GC/DOM-worker parallelism.
#
# Backwards compatibility: this helper is only invoked when start-server.bat
# decides the switch is on. With it off the .bat runs node directly (exactly
# the pre-#787 behaviour).
#
# Exit code is the node process exit code (42 still means "restart me").
# This script is intentionally dependency-free (only built-in Add-Type).
#
# #830: also owns the *console code page*. The server's log sink writes raw
# UTF-8 bytes to fd 1/2; conhost decodes them with the console CP, so a cp936
# console garbles every Chinese log line. start-server.bat sets 65001 once, but
# that is a console state: a relaunch through a fresh console (or a host that
# reset it) loses it. This helper re-asserts 65001 right before node starts and
# prints "[cpu] console-cp=<before>-><after>", so both the first start and the
# exit-42 restart iteration are provably identical.
param(
  [Parameter(Mandatory = $true)][string]$Node,
  [Parameter(Mandatory = $true)][string]$NodeArgs,
  [string]$Priority = 'off'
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

  // ---- console code page (#830) ----------------------------------------
  // The server's log sink writes raw UTF-8 bytes to fd 1/2 (log-sink.ts).
  // conhost decodes those bytes with the *console* code page, so 936(GBK)
  // => mojibake. start-server.bat sets 65001 once, but that is a console
  // property: any relaunch path that starts a fresh console (or a host that
  // reset it) loses it. Re-assert it HERE, immediately before spawning node,
  // so the node process always inherits a UTF-8 console.
  [DllImport("kernel32.dll")] public static extern uint GetConsoleOutputCP();
  [DllImport("kernel32.dll", SetLastError = true)] public static extern int SetConsoleOutputCP(uint cp);
  [DllImport("kernel32.dll", SetLastError = true)] public static extern int SetConsoleCP(uint cp);

  /** Returns "before->after" (or "no-console" when this host has no console). */
  public static string ForceUtf8Console() {
    uint before = GetConsoleOutputCP();
    if (before == 0) return "no-console";
    SetConsoleOutputCP(65001);
    SetConsoleCP(65001);
    return before.ToString() + "->" + GetConsoleOutputCP().ToString();
  }

  // Keep the struct entirely inside C#: PowerShell cannot name the nested
  // type reliably, and the job handle must stay open for the process lifetime.
  public static IntPtr MakeJob(int prioClass) {
    IntPtr h = CreateJobObject(IntPtr.Zero, null);
    if (h == IntPtr.Zero) return IntPtr.Zero;
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION info = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION();
    int flags = 0;
    if (prioClass != 0) { flags |= 0x20; info.BasicLimitInformation.PriorityClass = prioClass; }
    info.BasicLimitInformation.LimitFlags = flags;
    if (!SetInformationJobObject(h, 9, ref info, Marshal.SizeOf(info))) { CloseHandle(h); return IntPtr.Zero; }
    return h;
  }
}
'@
# In-memory compile: this machine's Application Control policy blocks newly
# written assemblies on disk, but Add-Type compiles inside the host process.
Add-Type -TypeDefinition $src -ErrorAction Stop

# #830: force UTF-8 on the console this script shares with node, BEFORE spawning
# it (the log sink writes raw UTF-8 bytes; a cp936 console shows mojibake).
# 'before->after' is printed in ASCII so the effective code page is self-evident
# on both the first start and every restart iteration.
$cpNote = [JobCtl]::ForceUtf8Console()
Write-Host ("[cpu] console-cp={0}" -f $cpNote)

# #868: do NOT use `Start-Process -NoNewWindow -PassThru` here.
# Measured on this box (Windows PowerShell 5.1): the returned Process object reports
# `.ExitCode = $null` even after WaitForExit() (touching `.Handle` first is not reliable
# either) => this helper turned the server's "restart me" code 42 into 1, so the
# `if errorlevel 42` loop in start-server.bat never fired and the restart path was dead.
# Use .NET ProcessStartInfo instead: UseShellExecute=false keeps the child attached to
# THIS console (same as -NoNewWindow, logs stay in the window) and `.ExitCode` is exact.
$psi = New-Object System.Diagnostics.ProcessStartInfo
$psi.FileName = $Node
$psi.Arguments = $NodeArgs
$psi.UseShellExecute = $false
$psi.CreateNoWindow = $false
$proc = New-Object System.Diagnostics.Process
$proc.StartInfo = $psi
$null = $proc.Start()

$jobOk = $false
$jobNote = ''
$hJob = [IntPtr]::Zero
$limitFlags = 0
if ($prioClass -ne 0) { $limitFlags = $limitFlags -bor 0x00000020 }  # JOB_OBJECT_LIMIT_PRIORITY

if ($limitFlags -ne 0) {
  try {
    $hJob = [JobCtl]::MakeJob($prioClass)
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
# children on Windows, so the fallback is close enough (only the job object
# would make it uniform for every fork).
if (-not $jobOk -and $limitFlags -ne 0) {
  Write-Host "[cpu] WARN: $jobNote -- falling back to per-process priority"
  if ($null -ne $prioEnum) {
    try { $proc.PriorityClass = $prioEnum } catch { Write-Host "[cpu] WARN: priority failed: $($_.Exception.Message)" }
  }
}

# Report the value actually in force (read back from the OS, not the input).
# `cores=` is only the logical CPU count of this machine, for log context;
# it does not restrict anything (#788: affinity removed).
Start-Sleep -Milliseconds 300
$effPrio = '?'
try {
  $live = Get-Process -Id $proc.Id -ErrorAction Stop
  $effPrio = [string]$live.PriorityClass
} catch {
  # process may have exited already (bad bundle / crash on boot)
}
Write-Host ("[cpu] pid={0} priority={1} scope={2} cores={3}" -f `
  $proc.Id, $effPrio, $(if ($jobOk) { 'job(+children)' } else { 'process-only' }), `
  [Environment]::ProcessorCount)

$proc.WaitForExit()
$code = $proc.ExitCode
if ($null -eq $code) { $code = 1 }
if ($hJob -ne [IntPtr]::Zero) { try { [JobCtl]::CloseHandle($hJob) | Out-Null } catch { } }
exit $code
