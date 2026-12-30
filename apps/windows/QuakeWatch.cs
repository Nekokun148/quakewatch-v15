// QuakeWatch for Windows: a small tray program that shows the web app's light view.
// Written for the C# 5 compiler included with Windows, so no SDK is needed to build it.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Runtime.Versioning;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Microsoft.Win32;

[assembly: AssemblyTitle("QuakeWatch")]
[assembly: AssemblyProduct("QuakeWatch")]
[assembly: TargetFramework(".NETFramework,Version=v4.6.2", FrameworkDisplayName = ".NET Framework 4.6.2")]

namespace QuakeWatch
{
    internal static class Program
    {
        private const string InstanceName = "Local\\QuakeWatchJP";

        [STAThread]
        private static void Main(string[] args)
        {
            Package.Open();
            Run(args);
        }

        // Kept apart from Main so that the WebView2 types are first looked up after Package can supply them.
        [MethodImpl(MethodImplOptions.NoInlining)]
        private static void Run(string[] args)
        {
            bool first;
            using (var mutex = new Mutex(true, InstanceName, out first))
            using (var show = new EventWaitHandle(false, EventResetMode.AutoReset, InstanceName + ".Show"))
            {
                // A crashed WebView2 restarts the program: wait for the old process to finish.
                if (!first && Array.IndexOf(args, "--restarted") >= 0)
                {
                    try { first = mutex.WaitOne(10000); }
                    catch (AbandonedMutexException) { first = true; }
                }
                if (!first) { show.Set(); return; }

                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                using (var window = new MainWindow())
                {
                    var wait = ThreadPool.RegisterWaitForSingleObject(show,
                        delegate { window.BeginInvoke(new Action(window.ShowWindow)); }, null, Timeout.Infinite, false);
                    window.Start(Array.IndexOf(args, "--tray") >= 0);
                    Application.Run();
                    wait.Unregister(null);
                }
                mutex.ReleaseMutex();
            }
        }
    }

    // The page, the WebView2 libraries and their licences are inside the program, so this one file is the whole app.
    internal static class Package
    {
        private static readonly Dictionary<string, byte[]> files = new Dictionary<string, byte[]>(StringComparer.Ordinal);
        private static readonly Dictionary<string, Assembly> libraries = new Dictionary<string, Assembly>(StringComparer.Ordinal);

        internal static string DataFolder
        {
            get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "QuakeWatchJP"); }
        }

        public static void Open()
        {
            using (var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("app.zip"))
            using (var archive = new ZipArchive(stream, ZipArchiveMode.Read))
            {
                foreach (var entry in archive.Entries.Where(item => item.Length > 0))
                {
                    using (var source = entry.Open())
                    using (var copy = new MemoryStream())
                    {
                        source.CopyTo(copy);
                        files[entry.FullName.Replace('\\', '/')] = copy.ToArray();
                    }
                }
            }
            AppDomain.CurrentDomain.AssemblyResolve += delegate(object sender, ResolveEventArgs e)
            {
                var name = new AssemblyName(e.Name).Name;
                Assembly library;
                if (libraries.TryGetValue(name, out library)) return library;
                var content = Find("bin/" + name + ".dll");
                if (content != null) libraries[name] = library = Assembly.Load(content);
                return library;
            };
        }

        public static byte[] Find(string path)
        {
            byte[] content;
            return files.TryGetValue(path, out content) ? content : null;
        }

        // Windows can load native code only from a file, so this one part is written to the data folder and checked at every start.
        public static string LoaderFolder()
        {
            var content = Find("bin/WebView2Loader.dll");
            string id;
            using (var hash = SHA256.Create()) id = BitConverter.ToString(hash.ComputeHash(content)).Replace("-", "").Substring(0, 16);
            var folder = Path.Combine(DataFolder, "bin", id);
            var file = Path.Combine(folder, "WebView2Loader.dll");
            if (!File.Exists(file) || !File.ReadAllBytes(file).SequenceEqual(content))
            {
                Directory.CreateDirectory(folder);
                File.WriteAllBytes(file, content);
            }
            return folder;
        }

        public static string ContentType(string path)
        {
            switch (Path.GetExtension(path))
            {
                case ".html": return "text/html; charset=utf-8";
                case ".js": return "text/javascript; charset=utf-8";
                case ".css": return "text/css; charset=utf-8";
                case ".svg": return "image/svg+xml";
                case ".wav": return "audio/wav";
                case ".json": return "application/json; charset=utf-8";
                default: return "text/plain; charset=utf-8";
            }
        }
    }

    internal sealed class MainWindow : Form
    {
        // VOICEVOX accepts requests from "localhost" pages by default. Nothing listens on a port:
        // WebView2 answers this address from the files inside this program.
        private const string Origin = "https://localhost";
        private const string StartPage = Origin + "/index.html?app=1";
        internal const string PublicSite = "https://nekokun148.github.io/quakewatch-v15/";
        private const string RuntimePage = "https://developer.microsoft.com/microsoft-edge/webview2/";
        private const string RunKey = "Software\\Microsoft\\Windows\\CurrentVersion\\Run";
        private const string RunValue = "QuakeWatchJP";
        private const string MessagePrefix = "announcement\n";
        private const string BridgeScript =
            "window.addEventListener('qw-announcement', e => window.chrome.webview.postMessage('announcement\\n' + e.detail.text));";

        private readonly WebView2 web = new WebView2();
        private readonly NotifyIcon tray = new NotifyIcon();
        private readonly ToolStripMenuItem autoStart = new ToolStripMenuItem("PCの起動時に自動で開始");
        private readonly DateTime started = DateTime.UtcNow;
        private MapWindow map;
        private bool quitting, trayHintShown;

        public MainWindow()
        {
            Text = "QuakeWatch";
            Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            BackColor = Color.FromArgb(11, 18, 32);
            AutoScaleMode = AutoScaleMode.Dpi;
            ClientSize = new Size(480, 760);
            MinimumSize = new Size(360, 420);
            StartPosition = FormStartPosition.CenterScreen;
            web.Dock = DockStyle.Fill;
            web.DefaultBackgroundColor = BackColor;
            Controls.Add(web);

            var menu = new ContextMenuStrip();
            menu.Items.Add("QuakeWatchを開く", null, delegate { ShowWindow(); });
            menu.Items.Add("通知のテスト", null, delegate { Notify("通知のテスト", "この形で速報をお知らせします。"); });
            menu.Items.Add("地図を開く", null, delegate { ShowMap(); });
            menu.Items.Add(new ToolStripSeparator());
            autoStart.Click += delegate { ToggleAutoStart(); };
            menu.Items.Add(autoStart);
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("バージョンとライセンス", null, delegate { ShowAbout(); });
            menu.Items.Add("終了（受信を止める）", null, delegate { Quit(); });
            menu.Opening += delegate { autoStart.Checked = AutoStartEnabled(); };

            tray.Icon = Icon;
            tray.Text = "QuakeWatch";
            tray.ContextMenuStrip = menu;
            tray.MouseClick += delegate(object sender, MouseEventArgs e) { if (e.Button == MouseButtons.Left) ShowWindow(); };
            tray.BalloonTipClicked += delegate { ShowWindow(); };
            tray.Visible = true;
            SystemEvents.PowerModeChanged += OnPowerModeChanged;
        }

        public async void Start(bool inTray)
        {
            // Creates the window handles so the page also runs when the program starts in the tray.
            var handle = web.Handle;
            RepairAutoStart();
            if (!inTray) ShowWindow();
            try { await OpenPage(); }
            catch (WebView2RuntimeNotFoundException)
            {
                if (MessageBox.Show("画面の表示に必要な「Microsoft Edge WebView2 ランタイム」が見つかりません。\n\nMicrosoftの入手ページを開きますか？",
                    "QuakeWatch", MessageBoxButtons.YesNo, MessageBoxIcon.Warning) == DialogResult.Yes) OpenExternal(RuntimePage);
                Quit();
            }
            catch (Exception error)
            {
                MessageBox.Show("QuakeWatchを開始できませんでした。\n\n" + error.Message, "QuakeWatch", MessageBoxButtons.OK, MessageBoxIcon.Error);
                Quit();
            }
        }

        private async Task OpenPage()
        {
            CoreWebView2Environment.SetLoaderDllFolderPath(Package.LoaderFolder());
            // Sound must play without a click, and timers must not slow down while the window is closed.
            var options = new CoreWebView2EnvironmentOptions(
                "--autoplay-policy=no-user-gesture-required --disable-background-timer-throttling --disable-renderer-backgrounding");
            var environment = await CoreWebView2Environment.CreateAsync(null, Package.DataFolder, options);
            await web.EnsureCoreWebView2Async(environment);

            var core = web.CoreWebView2;
            core.Settings.AreDevToolsEnabled = false;
            core.Settings.AreHostObjectsAllowed = false;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.IsPasswordAutosaveEnabled = false;
            core.Settings.IsGeneralAutofillEnabled = false;
            core.AddWebResourceRequestedFilter(Origin + "/*", CoreWebView2WebResourceContext.All);
            core.WebResourceRequested += OnWebResourceRequested;
            core.PermissionRequested += OnPermissionRequested;
            core.NavigationStarting += OnNavigationStarting;
            core.NavigationCompleted += OnNavigationCompleted;
            core.NewWindowRequested += OnNewWindowRequested;
            core.WebMessageReceived += OnWebMessageReceived;
            core.ProcessFailed += OnProcessFailed;
            await core.AddScriptToExecuteOnDocumentCreatedAsync(BridgeScript);
            UpdateMemoryTarget();
            core.Navigate(StartPage);
        }

        public void ShowWindow()
        {
            web.Visible = true;
            Show();
            if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
            Activate();
            UpdateMemoryTarget();
        }

        // The map with live monitor images runs in its own window, only while that window is open.
        private void ShowMap()
        {
            if (web.CoreWebView2 == null) return;
            if (map == null || map.IsDisposed)
            {
                map = new MapWindow(web.CoreWebView2.Environment, Icon);
                map.Show();
            }
            if (map.WindowState == FormWindowState.Minimized) map.WindowState = FormWindowState.Normal;
            map.Activate();
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            // Closing the window keeps receiving; only the tray menu or Windows itself ends the program.
            // (The taskbar and other programs report a different reason than the X button.)
            if (!quitting && e.CloseReason != CloseReason.WindowsShutDown)
            {
                e.Cancel = true;
                // Hiding only the window would leave the page drawing: WinForms does not tell the control.
                web.Visible = false;
                Hide();
                UpdateMemoryTarget();
                if (!trayHintShown)
                {
                    trayHintShown = true;
                    Notify("受信を続けています", "終了するときは、画面右下のQuakeWatchのアイコンを右クリックしてください。");
                }
            }
            base.OnFormClosing(e);
        }

        protected override void OnFormClosed(FormClosedEventArgs e)
        {
            base.OnFormClosed(e);
            Quit();
        }

        private void Quit()
        {
            if (quitting) return;
            quitting = true;
            SystemEvents.PowerModeChanged -= OnPowerModeChanged;
            tray.Visible = false;
            tray.Dispose();
            Application.Exit();
        }

        private void UpdateMemoryTarget()
        {
            if (web.CoreWebView2 == null) return;
            web.CoreWebView2.MemoryUsageTargetLevel = Visible
                ? CoreWebView2MemoryUsageTargetLevel.Normal : CoreWebView2MemoryUsageTargetLevel.Low;
        }

        private void Notify(string title, string text)
        {
            // Windows truncates longer texts itself; keep the cut visible.
            if (text.Length > 250) text = text.Substring(0, 249) + "…";
            tray.ShowBalloonTip(10000, title, text, ToolTipIcon.None);
        }

        private void OnWebMessageReceived(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            if (!IsAppPage(e.Source)) return;
            string message;
            try { message = e.TryGetWebMessageAsString(); } catch (ArgumentException) { return; }
            if (message == null || !message.StartsWith(MessagePrefix, StringComparison.Ordinal)) return;
            if (ActiveForm == this) return; // The page itself is already showing it.
            var text = message.Substring(MessagePrefix.Length);
            var end = text.IndexOf('。');
            Notify(end > 0 && end <= 40 ? text.Substring(0, end) : "地震・津波のお知らせ",
                end > 0 && end <= 40 && end + 1 < text.Length ? text.Substring(end + 1) : text);
        }

        // Every request to the page's own address is answered here, also unknown ones, so none reaches the network.
        private void OnWebResourceRequested(object sender, CoreWebView2WebResourceRequestedEventArgs e)
        {
            var path = new Uri(e.Request.Uri).AbsolutePath.TrimStart('/');
            var content = Package.Find("web/" + path);
            var environment = web.CoreWebView2.Environment;
            e.Response = content == null ? environment.CreateWebResourceResponse(null, 404, "Not Found", "")
                : environment.CreateWebResourceResponse(new MemoryStream(content, false), 200, "OK",
                    "Content-Type: " + Package.ContentType(path) + "\nCache-Control: no-store\nX-Content-Type-Options: nosniff");
        }

        private void ShowAbout()
        {
            var text = new StringBuilder("QuakeWatch for Windows " + Application.ProductVersion + "\n" + PublicSite + "\n");
            foreach (var name in new[] { "web/ABOUT.md", "WebView2-LICENSE.txt", "WebView2-NOTICE.txt", "web/THIRD_PARTY_NOTICES.md" })
                text.Append("\n――――――――――――――――\n" + (name == "web/ABOUT.md" ? "このアプリについて" : name.Replace("web/", "")) + "\n\n" + Encoding.UTF8.GetString(Package.Find(name)).TrimStart('\uFEFF') + "\n");
            var about = new Form { Text = "QuakeWatch - バージョンとライセンス", Icon = Icon, ClientSize = new Size(640, 520), StartPosition = FormStartPosition.CenterScreen, AutoScaleMode = AutoScaleMode.Dpi };
            var box = new TextBox { Multiline = true, ReadOnly = true, ScrollBars = ScrollBars.Vertical, Dock = DockStyle.Fill, BackColor = Color.White,
                Text = text.ToString().Replace("\r\n", "\n").Replace("\n", "\r\n") };
            about.Controls.Add(box);
            box.Select(0, 0);
            about.Show();
        }

        private void OnPermissionRequested(object sender, CoreWebView2PermissionRequestedEventArgs e)
        {
            // The only local connection the page makes is VOICEVOX on 127.0.0.1.
            var allowed = IsAppPage(e.Uri) && (e.PermissionKind == CoreWebView2PermissionKind.LoopbackNetwork
                || e.PermissionKind == CoreWebView2PermissionKind.LocalNetwork || e.PermissionKind == CoreWebView2PermissionKind.Autoplay);
            e.State = allowed ? CoreWebView2PermissionState.Allow : CoreWebView2PermissionState.Deny;
            e.SavesInProfile = false;
            e.Handled = true;
        }

        private void OnNavigationStarting(object sender, CoreWebView2NavigationStartingEventArgs e)
        {
            if (IsAppPage(e.Uri)) return;
            e.Cancel = true;
            if (e.IsUserInitiated) OpenExternal(e.Uri);
        }

        private void OnNewWindowRequested(object sender, CoreWebView2NewWindowRequestedEventArgs e)
        {
            e.Handled = true;
            if (!e.IsUserInitiated) return;
            if (e.Uri == PublicSite) ShowMap(); else OpenExternal(e.Uri);
        }

        private void OnNavigationCompleted(object sender, CoreWebView2NavigationCompletedEventArgs e)
        {
            if (!e.IsSuccess && e.WebErrorStatus != CoreWebView2WebErrorStatus.OperationCanceled)
                Notify("画面を開けませんでした", "QuakeWatchを終了して、もう一度起動してください。");
        }

        private void OnProcessFailed(object sender, CoreWebView2ProcessFailedEventArgs e)
        {
            if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited)
            {
                BeginInvoke(new Action(web.Reload));
                return;
            }
            if (e.ProcessFailedKind != CoreWebView2ProcessFailedKind.BrowserProcessExited) return;
            // Restart once; a crash right after starting would only repeat.
            if (DateTime.UtcNow - started < TimeSpan.FromMinutes(1))
            {
                Notify("受信が止まりました", "表示部品が終了しました。QuakeWatchを起動し直してください。");
                return;
            }
            Process.Start(Application.ExecutablePath, Visible ? "--restarted" : "--restarted --tray");
            BeginInvoke(new Action(Quit));
        }

        private void OnPowerModeChanged(object sender, PowerModeChangedEventArgs e)
        {
            // Connections made before sleep are dead: ask the page to connect again right away.
            if (e.Mode != PowerModes.Resume || !IsHandleCreated) return;
            BeginInvoke(new Action(async delegate
            {
                await Task.Delay(5000);
                if (!quitting && web.CoreWebView2 != null)
                    await web.CoreWebView2.ExecuteScriptAsync("document.getElementById('reconnect').click()");
            }));
        }

        private static bool IsAppPage(string address)
        {
            return address != null && (address == Origin || address.StartsWith(Origin + "/", StringComparison.Ordinal));
        }

        internal static void OpenExternal(string address)
        {
            Uri uri;
            if (!Uri.TryCreate(address, UriKind.Absolute, out uri) || (uri.Scheme != Uri.UriSchemeHttps && uri.Scheme != Uri.UriSchemeHttp)) return;
            try { Process.Start(new ProcessStartInfo(uri.AbsoluteUri) { UseShellExecute = true }); } catch (System.ComponentModel.Win32Exception) { }
        }

        private static string AutoStartCommand()
        {
            return "\"" + Application.ExecutablePath + "\" --tray";
        }

        private static bool AutoStartEnabled()
        {
            using (var key = Registry.CurrentUser.OpenSubKey(RunKey))
                return key != null && string.Equals(key.GetValue(RunValue) as string, AutoStartCommand(), StringComparison.OrdinalIgnoreCase);
        }

        // The single file is easy to move: when the registered copy is gone, start this one instead.
        private static void RepairAutoStart()
        {
            using (var key = Registry.CurrentUser.OpenSubKey(RunKey, true))
            {
                var command = key == null ? null : key.GetValue(RunValue) as string;
                if (string.IsNullOrEmpty(command) || AutoStartEnabled()) return;
                var parts = command.Split('"');
                if (parts.Length > 1 && !File.Exists(parts[1])) key.SetValue(RunValue, AutoStartCommand());
            }
        }

        private static void ToggleAutoStart()
        {
            var enabled = AutoStartEnabled();
            using (var key = Registry.CurrentUser.CreateSubKey(RunKey))
            {
                if (enabled) key.DeleteValue(RunValue, false);
                else key.SetValue(RunValue, AutoStartCommand());
            }
        }
    }

    // Shows the public web page, because the monitor image relay only answers that site.
    internal sealed class MapWindow : Form
    {
        private readonly WebView2 web = new WebView2();
        private readonly CoreWebView2Environment environment;
        private FormWindowState windowed;

        public MapWindow(CoreWebView2Environment environment, Icon icon)
        {
            this.environment = environment;
            Text = "QuakeWatch - 地図";
            Icon = icon;
            BackColor = Color.FromArgb(11, 18, 32);
            AutoScaleMode = AutoScaleMode.Dpi;
            var screen = Screen.FromPoint(Cursor.Position).WorkingArea;
            Size = new Size(Math.Min(1360, screen.Width), Math.Min(880, screen.Height));
            MinimumSize = new Size(480, 420);
            StartPosition = FormStartPosition.CenterScreen;
            web.Dock = DockStyle.Fill;
            web.DefaultBackgroundColor = BackColor;
            Controls.Add(web);
        }

        protected override async void OnLoad(EventArgs e)
        {
            base.OnLoad(e);
            try
            {
                await web.EnsureCoreWebView2Async(environment);
                if (IsDisposed) return;
                var core = web.CoreWebView2;
                core.Settings.AreDevToolsEnabled = false;
                core.Settings.AreHostObjectsAllowed = false;
                core.Settings.IsStatusBarEnabled = false;
                // The main window sounds every alert; a second voice would only overlap it.
                core.IsMuted = true;
                core.NavigationStarting += delegate(object sender, CoreWebView2NavigationStartingEventArgs args)
                {
                    if (args.Uri.StartsWith(MainWindow.PublicSite, StringComparison.Ordinal)) return;
                    args.Cancel = true;
                    if (args.IsUserInitiated) MainWindow.OpenExternal(args.Uri);
                };
                core.NewWindowRequested += delegate(object sender, CoreWebView2NewWindowRequestedEventArgs args)
                {
                    args.Handled = true;
                    if (args.IsUserInitiated) MainWindow.OpenExternal(args.Uri);
                };
                core.ProcessFailed += delegate(object sender, CoreWebView2ProcessFailedEventArgs args)
                {
                    if (args.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited) BeginInvoke(new Action(web.Reload));
                };
                // The button on the map asks for the whole screen, so the window frame has to go as well.
                core.ContainsFullScreenElementChanged += delegate
                {
                    if (core.ContainsFullScreenElement)
                    {
                        windowed = WindowState;
                        WindowState = FormWindowState.Normal; // A maximized window would keep the taskbar visible.
                        FormBorderStyle = FormBorderStyle.None;
                        WindowState = FormWindowState.Maximized;
                    }
                    else
                    {
                        FormBorderStyle = FormBorderStyle.Sizable;
                        WindowState = windowed;
                    }
                };
                core.Navigate(MainWindow.PublicSite + "?view=map");
            }
            catch (Exception error)
            {
                if (!IsDisposed) MessageBox.Show(this, "地図を開けませんでした。\n\n" + error.Message, Text, MessageBoxButtons.OK, MessageBoxIcon.Warning);
            }
        }
    }
}
