# The runner accepts one JSON command per line from the local companion only.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$source = @'
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;

public static class WatchglassWindow
{
    [StructLayout(LayoutKind.Sequential)]
    private struct Rect { public int Left, Top, Right, Bottom; }

    private delegate bool WindowCallback(IntPtr window, IntPtr parameter);
    [DllImport("user32.dll")]
    private static extern bool EnumWindows(WindowCallback visit, IntPtr parameter);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetClassName(IntPtr window, StringBuilder name, int capacity);
    [DllImport("user32.dll", EntryPoint = "GetWindowLongW")]
    private static extern int GetWindowLong(IntPtr window, int index);
    [DllImport("user32.dll")]
    private static extern IntPtr GetDesktopWindow();
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetWindowText(IntPtr window, StringBuilder title, int capacity);
    [DllImport("user32.dll")]
    private static extern bool IsWindow(IntPtr target);
    [DllImport("user32.dll")]
    private static extern bool IsWindowVisible(IntPtr target);
    [DllImport("user32.dll")]
    private static extern bool IsIconic(IntPtr target);
    [DllImport("user32.dll")]
    private static extern bool GetClientRect(IntPtr target, out Rect rect);
    [DllImport("user32.dll")]
    private static extern bool PrintWindow(IntPtr target, IntPtr destination, uint flags);
    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr target, out uint processId);
    [DllImport("user32.dll")]
    private static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
    [DllImport("dwmapi.dll")]
    private static extern int DwmGetWindowAttribute(IntPtr target, uint attribute, out int value, int size);

    public static void UsePhysicalPixels() {
        try { SetThreadDpiAwarenessContext(new IntPtr(-4)); }
        catch (EntryPointNotFoundException) { }
    }

    public static bool Matches(IntPtr handle, int pid, long started) {
        uint actual;
        if (!IsWindow(handle) || GetWindowThreadProcessId(handle, out actual) == 0 || actual != pid) return false;
        try {
            using (var process = Process.GetProcessById(pid)) {
                return !process.HasExited && process.StartTime.ToUniversalTime().Ticks == started;
            }
        }
        catch (ArgumentException) { return false; }
        catch (InvalidOperationException) { return false; }
    }

    private static bool SelectableApplication(IntPtr window) {
        if (window == GetDesktopWindow() || !IsWindowVisible(window) || (GetWindowLong(window, -20) & 128) != 0)
            return false;
        var name = new StringBuilder(128);
        if (GetClassName(window, name, name.Capacity) == 0) return false;
        string type = name.ToString();
        return type != "Progman" && type != "WorkerW" && type != "Shell_TrayWnd" && type != "Shell_SecondaryTrayWnd";
    }

    public static List<string[]> ListVisibleWindows()
    {
        var windows = new List<string[]>();
        EnumWindows((window, ignored) => {
            if (windows.Count >= 64) return false;
            if (!SelectableApplication(window)) return true;
            int cloaked;
            if (DwmGetWindowAttribute(window, 14, out cloaked, 4) == 0 && cloaked != 0) return true;
            var title = new StringBuilder(121);
            if (GetWindowText(window, title, title.Capacity) == 0) return true;
            uint pid;
            if (GetWindowThreadProcessId(window, out pid) == 0 || pid > Int32.MaxValue) return true;
            try {
                using (var process = Process.GetProcessById((int)pid)) {
                    if (process.HasExited) return true;
                    windows.Add(new[] { title.ToString(), window.ToInt64().ToString(), pid.ToString(),
                        process.StartTime.ToUniversalTime().Ticks.ToString() });
                }
            }
            catch (ArgumentException) { }
            catch (InvalidOperationException) { }
            catch (System.ComponentModel.Win32Exception) { }
            return true;
        }, IntPtr.Zero);
        return windows;
    }

    public static string[] Capture(long target, int pid, long started)
    {
        var handle = new IntPtr(target);
        if (!Matches(handle, pid, started)) return new[] { "SOURCE_REPLACED" };
        if (!SelectableApplication(handle)) return new[] { "WINDOW_UNAVAILABLE" };
        int cloaked;
        if (IsIconic(handle) || !IsWindowVisible(handle)
            || DwmGetWindowAttribute(handle, 14, out cloaked, 4) == 0 && cloaked != 0)
            return new[] { "WINDOW_HIDDEN" };
        Rect client;
        if (!GetClientRect(handle, out client)) return new[] { "WINDOW_UNAVAILABLE" };
        int width = client.Right - client.Left, height = client.Bottom - client.Top;
        if (width < 32 || height < 32 || width > 7680 || height > 4320 || (long)width * height > 16777216)
            return new[] { "UNSUPPORTED_GEOMETRY" };
        double scale = Math.Min(1.0, 480.0 / Math.Max(width, height));
        using (var bitmap = new Bitmap(width, height, PixelFormat.Format24bppRgb))
        using (var graphics = Graphics.FromImage(bitmap)) {
            IntPtr destination = graphics.GetHdc();
            try {
                if (!PrintWindow(handle, destination, 1)) return new[] { "COMPOSITOR_UNAVAILABLE" };
            }
            finally { graphics.ReleaseHdc(destination); }
            if (!Matches(handle, pid, started) || IsIconic(handle) || !GetClientRect(handle, out client)
                || client.Right - client.Left != width || client.Bottom - client.Top != height)
                return new[] { "SOURCE_CHANGED" };
            using (var normalized = new Bitmap(bitmap, Math.Max(1, (int)(width * scale)), Math.Max(1, (int)(height * scale))))
            using (var encoded = new MemoryStream()) {
                normalized.Save(encoded, ImageFormat.Jpeg);
                if (encoded.Length > 262144) return new[] { "FRAME_TOO_LARGE" };
                return new[] { "FRAME", width.ToString(), height.ToString(), normalized.Width.ToString(),
                    normalized.Height.ToString(), Convert.ToBase64String(encoded.ToArray()) };
            }
        }
    }
}
'@
Add-Type -TypeDefinition $source -ReferencedAssemblies System.Drawing
[WatchglassWindow]::UsePhysicalPixels()
[Console]::Out.WriteLine('{"ready":true}')
while ($null -ne ($line = [Console]::In.ReadLine())) {
    try {
        $request = ConvertFrom-Json -InputObject $line
        switch -CaseSensitive ($request.action) {
            'list' {
                $windows = @(
                    foreach ($entry in [WatchglassWindow]::ListVisibleWindows()) {
                        @{
                            name = $entry[0] -replace '[\p{Cc}\p{Cf}]',''
                            handle = $entry[1]
                            process = [int]$entry[2]
                            started = $entry[3]
                        }
                    }
                )
                $reply = @{ sources = $windows }
            }
            'frame' {
                $frame = [WatchglassWindow]::Capture([long]$request.handle,[int]$request.process,[long]$request.started)
                if ($frame[0] -eq 'FRAME') {
                    $reply = @{ geometry = @([int]$frame[1],[int]$frame[2],[int]$frame[3],[int]$frame[4]); jpeg = $frame[5] }
                } else { $reply = @{ error = $frame[0] } }
            }
            default { $reply = @{ error = 'COMMAND_UNKNOWN' } }
        }
    } catch { $reply = @{ error = 'PROVIDER_UNAVAILABLE' } }
    [Console]::Out.WriteLine(($reply | ConvertTo-Json -Compress -Depth 4))
}
