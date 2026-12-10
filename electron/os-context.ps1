Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class OsContext {
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("shell32.dll")] static extern int SHQueryUserNotificationState(out int state);
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
  static extern bool QueryFullProcessImageNameW(IntPtr p, uint flags, StringBuilder s, ref int size);

  public static bool IsFullscreen() {
    int state;
    // 2 = QUNS_BUSY, 3 = QUNS_RUNNING_D3D_FULL_SCREEN, 4 = QUNS_PRESENTATION_MODE
    if (SHQueryUserNotificationState(out state) != 0) return false;
    return state == 2 || state == 3 || state == 4;
  }

  public static string[] Foreground() {
    IntPtr h = GetForegroundWindow();
    if (h == IntPtr.Zero) return new string[] { "", "" };
    var title = new StringBuilder(512);
    GetWindowText(h, title, title.Capacity);
    string exe = "";
    uint pid;
    GetWindowThreadProcessId(h, out pid);
    if (pid != 0) {
      IntPtr p = OpenProcess(0x1000, false, pid);
      if (p != IntPtr.Zero) {
        var path = new StringBuilder(1024);
        int size = path.Capacity;
        if (QueryFullProcessImageNameW(p, 0, path, ref size)) {
          exe = System.IO.Path.GetFileName(path.ToString());
        }
        CloseHandle(p);
      }
    }
    return new string[] { exe, title.ToString() };
  }
}
'@

while ($true) {
  $fg = [OsContext]::Foreground()
  [pscustomobject]@{
    processName  = $fg[0]
    windowTitle  = $fg[1]
    isFullscreen = [OsContext]::IsFullscreen()
  } | ConvertTo-Json -Compress
  [Console]::Out.Flush()
  Start-Sleep -Seconds 3
}
