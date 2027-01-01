//! 墨池桌面版的殼。
//!
//! 做的事只有三件，畫面和功能全部照舊是 web6 網頁：
//! 1. 背景開 server.py（跟 start-web6.bat 一樣的環境變數），已經開著就直接接上；
//! 2. 開一個 WebView2 視窗顯示 http://127.0.0.1:埠/（跟 Edge 同一個引擎）；
//! 3. 關掉視窗時把自己開的伺服器（連它開的子程式）一起收掉。
//!
//! 安裝版（安裝檔裝的：exe 旁邊有 app\server.py，app\python 是附的 Python）另外：
//! 4. 啟動後到 GitHub Release 看有沒有新版，有就在頁面右上角放一張小卡（src/update-ribbon.js），
//!    按「更新並重開」才下載；更新檔有簽章，對不上不裝。裝的時候只換程式，app\data、卡面不動。
//! 5. 已經開著再雙擊：不另開一份，把開著的視窗叫到前面。
//!
//! 「跟網頁一模一樣」要另外補的：拖放檔案交給網頁、Ctrl+滾輪縮放、讀剪貼簿、
//! target=_blank（同站開新視窗、外站交給預設瀏覽器）、網頁要求全螢幕時視窗跟著全螢幕、標題跟著網頁。

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::fs::{self, File};
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::os::windows::io::AsRawHandle;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use tauri::webview::{NewWindowFeatures, NewWindowResponse, PageLoadEvent};
use tauri::window::Color;
use tauri::{AppHandle, Manager, RunEvent, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent, Wry};
use tauri_plugin_updater::{Update, UpdaterExt};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
/// start-web6.bat 的預設埠
const DEFAULT_PORT: u16 = 8796;
/// web6 的 theme-color：視窗還沒畫出來之前的底色，不要白一下
const BG: Color = Color(0x0f, 0x12, 0x17, 0xff);
/// 主視窗一開是開場（墨入池）的第一格：一池清水的顏色
const WATER: Color = Color(0xc8, 0xc7, 0xc1, 0xff);
/// 啟動畫面載好了沒（載好才交棒，開場才演得到）
static SPLASH_READY: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
/// 伺服器最多等多久（第一次啟動要載入詞庫）
const BOOT_TIMEOUT: Duration = Duration::from_secs(90);

static POPUPS: AtomicUsize = AtomicUsize::new(0);
/// 自己開的伺服器（接上別人開的就是 None：關視窗時不動它）
static SERVER: Mutex<Option<Child>> = Mutex::new(None);

/// 有新版時的那一版（按「更新」才下載）
static UPDATE: Mutex<Option<Update>> = Mutex::new(None);
/// 小卡目前的樣子（JSON，給 update-ribbon.js）；None＝不顯示。換頁後照這個重放。
static RIBBON: Mutex<Option<String>> = Mutex::new(None);
static APP: OnceLock<AppHandle> = OnceLock::new();
const RIBBON_JS: &str = include_str!("update-ribbon.js");

/// 這個資料夾是墨池：主 repo（web6/index.html）或開源版／安裝版（web/index.html，伺服器找不到 web6 就用 web）
fn is_root(dir: &Path) -> bool {
    dir.join("server.py").is_file() && (dir.join("web6").join("index.html").is_file() || dir.join("web").join("index.html").is_file())
}

/// 安裝版：exe 旁邊的 app\ 就是墨池（安裝檔把程式放在那裡）
fn installed_root() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let app = exe.parent()?.join("app");
    is_root(&app).then_some(app)
}

/// 墨池的資料夾：MOCHI_ROOT；安裝版是 exe 旁邊的 app\；不然從 exe 所在的資料夾往上找有 server.py 的那一層
fn find_root() -> Option<PathBuf> {
    if let Ok(p) = std::env::var("MOCHI_ROOT") {
        let p = PathBuf::from(p);
        if is_root(&p) {
            return Some(p);
        }
    }
    if let Some(app) = installed_root() {
        return Some(app);
    }
    let exe = std::env::current_exe().ok()?;
    exe.ancestors().skip(1).find(|d| is_root(d)).map(Path::to_path_buf)
}

fn port() -> u16 {
    std::env::var("PORT").ok().and_then(|p| p.trim().parse().ok()).unwrap_or(DEFAULT_PORT)
}

/// 這個埠上是不是墨池（首頁回 200、內容有「墨池」）。不打 /api/ping：它會去問 ComfyUI，ComfyUI 卡住要等 8 秒。
fn is_mochi(port: u16) -> bool {
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let Ok(mut s) = TcpStream::connect_timeout(&addr, Duration::from_millis(300)) else {
        return false;
    };
    let _ = s.set_read_timeout(Some(Duration::from_secs(3)));
    let _ = s.set_write_timeout(Some(Duration::from_secs(1)));
    let req = format!("GET / HTTP/1.0\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n");
    if s.write_all(req.as_bytes()).is_err() {
        return false;
    }
    let mut buf = Vec::new();
    let mut chunk = [0u8; 16384];
    while buf.len() < 512 * 1024 {
        match s.read(&mut chunk) {
            Ok(0) | Err(_) => break,
            Ok(n) => buf.extend_from_slice(&chunk[..n]),
        }
        let text = String::from_utf8_lossy(&buf);
        if text.contains("墨池") {
            break;
        }
    }
    let text = String::from_utf8_lossy(&buf);
    let ok = text.starts_with("HTTP/1.") && text.lines().next().is_some_and(|l| l.contains(" 200"));
    ok && text.contains("墨池")
}

/// 跟 start.bat 一樣：附的 python\python.exe（安裝版、免安裝包）優先，再找 python、py -3，要 3.9 以上
fn find_python(root: &Path) -> Option<(String, Vec<String>)> {
    let bundled = root.join("python").join("python.exe");
    if bundled.is_file() {
        return Some((bundled.to_string_lossy().into_owned(), vec![]));
    }
    let check = ["-c", "import sys; raise SystemExit(sys.version_info < (3, 9))"];
    for (exe, pre) in [("python", vec![]), ("py", vec!["-3".to_string()])] {
        let ok = Command::new(exe)
            .args(&pre)
            .args(check)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .creation_flags(CREATE_NO_WINDOW)
            .status()
            .is_ok_and(|s| s.success());
        if ok {
            return Some((exe.to_string(), pre));
        }
    }
    None
}

fn log_path(root: &Path) -> PathBuf {
    root.join("data").join("desktop-server.log")
}

/// 開 server.py。輸出寫到 data/desktop-server.log（原本在黑色視窗裡的那些字）。
fn spawn_server(root: &Path, port: u16) -> Result<Child, String> {
    let (exe, pre) = find_python(root).ok_or_else(|| {
        "找不到 Python 3.9 以上。請先安裝 Python（安裝時勾選 Add python.exe to PATH）。\nPython 3.9 or newer not found.".to_string()
    })?;
    let log = log_path(root);
    let _ = fs::create_dir_all(log.parent().unwrap());
    let out = File::create(&log).map_err(|e| format!("寫不了 {}：{e}", log.display()))?;
    let err = out.try_clone().map_err(|e| e.to_string())?;
    let mut cmd = Command::new(&exe);
    let web_dir = if root.join("web6").join("index.html").is_file() { "web6" } else { "web" };
    cmd.args(&pre)
        .arg("server.py")
        .current_dir(root)
        .env("WEB_DIR", web_dir)
        .env("PORT", port.to_string())
        .env("PYTHONUTF8", "1")
        .env("PYTHONUNBUFFERED", "1")
        .env_remove("OPEN_BROWSER")
        .stdin(Stdio::null())
        .stdout(out)
        .stderr(err)
        // 沒有視窗的主控台：它再開的子程式（烘卡面、下載）也跟著沒有視窗
        .creation_flags(CREATE_NO_WINDOW);
    // 從資料夾跑（開發）：跟 start.bat 一樣聽 0.0.0.0（Tailscale、手機連得到）。
    // 安裝版不設：伺服器預設只聽本機，第一次開不會跳 Windows 防火牆的詢問（壓在開場上）；
    // 要讓手機連，在 app\config.json 設 server.host 或環境變數 HOST。
    if std::env::var_os("HOST").is_none() && installed_root().is_none() {
        cmd.env("HOST", "0.0.0.0");
    }
    let child = cmd.spawn().map_err(|e| format!("開不了伺服器（{exe}）：{e}"))?;
    tie_to_us(&child);
    Ok(child)
}

/// 把伺服器放進「這個程式結束就全部結束」的工作群組：視窗關掉、甚至殼當掉，伺服器和它開的子程式都不會留在背景。
fn tie_to_us(child: &Child) {
    use windows::Win32::Foundation::HANDLE;
    use windows::Win32::System::JobObjects::*;
    unsafe {
        let Ok(job) = CreateJobObjectW(None, windows::core::PCWSTR::null()) else {
            return;
        };
        let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        let _ = SetInformationJobObject(
            job,
            JobObjectExtendedLimitInformation,
            &info as *const _ as *const std::ffi::c_void,
            std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
        );
        let _ = AssignProcessToJobObject(job, HANDLE(child.as_raw_handle()));
        // 不關這個 handle（HANDLE 不會自己關）：程式結束時系統才關，那時整組一起收掉
        let _ = job;
    }
}

fn log_tail(root: &Path, lines: usize) -> String {
    let text = fs::read(log_path(root)).map(|b| String::from_utf8_lossy(&b).into_owned()).unwrap_or_default();
    let all: Vec<&str> = text.lines().filter(|l| !l.trim().is_empty()).collect();
    all[all.len().saturating_sub(lines)..].join("\n")
}

fn splash(win: &WebviewWindow, func: &str, text: &str) {
    let arg = serde_json::to_string(text).unwrap_or_else(|_| "\"\"".into());
    let _ = win.eval(format!("window.{func} && window.{func}({arg})"));
}

/// 伺服器好了：交給啟動畫面（開場演到字浮出來才換頁，網頁接著演墨退開）。啟動畫面沒載好就直接換。
fn hand_over(win: &WebviewWindow, url: &str) {
    let t0 = Instant::now();
    while !SPLASH_READY.load(Ordering::Relaxed) && t0.elapsed() < Duration::from_secs(3) {
        std::thread::sleep(Duration::from_millis(50));
    }
    let arg = serde_json::to_string(url).unwrap_or_default();
    if win.eval(format!("window.mochiGo ? window.mochiGo({arg}) : (location.href = {arg})")).is_err() {
        let _ = win.navigate(url.parse().unwrap());
    }
}

/// 背景：接上或開伺服器，好了就把視窗換成墨池
fn boot(win: WebviewWindow) {
    let port = port();
    let url = format!("http://127.0.0.1:{port}/");
    if is_mochi(port) {
        hand_over(&win, &url);
        return;
    }
    let Some(root) = find_root() else {
        splash(&win, "fail", "找不到墨池的資料夾（要有 server.py 和 web6）。\n把這個 exe 放在墨池資料夾裡，或設定 MOCHI_ROOT。");
        return;
    };
    // 埠被別的程式占著（不是墨池）：不要再開一份，講清楚
    if TcpStream::connect_timeout(&SocketAddr::from(([127, 0, 0, 1], port)), Duration::from_millis(300)).is_ok() {
        // 可能是墨池剛好在啟動中：等一下再看一次
        std::thread::sleep(Duration::from_secs(2));
        if is_mochi(port) {
            hand_over(&win, &url);
            return;
        }
        splash(&win, "fail", &format!("埠 {port} 被別的程式占用了。\n關掉那個程式，或設定環境變數 PORT 換一個埠。"));
        return;
    }
    let child = match spawn_server(&root, port) {
        Ok(c) => c,
        Err(e) => {
            splash(&win, "fail", &e);
            return;
        }
    };
    *SERVER.lock().unwrap() = Some(child);
    let start = Instant::now();
    loop {
        if is_mochi(port) {
            hand_over(&win, &url);
            return;
        }
        let exited = SERVER.lock().unwrap().as_mut().and_then(|c| c.try_wait().ok().flatten());
        if let Some(status) = exited {
            let tail = log_tail(&root, 12);
            splash(&win, "fail", &format!("伺服器結束了（{status}）。\n{tail}\n\n完整紀錄：data\\desktop-server.log"));
            return;
        }
        if start.elapsed() > BOOT_TIMEOUT {
            splash(&win, "fail", &format!("伺服器 {} 秒還沒好。\n{}\n\n完整紀錄：data\\desktop-server.log", BOOT_TIMEOUT.as_secs(), log_tail(&root, 12)));
            return;
        }
        let secs = start.elapsed().as_secs();
        if secs >= 7 {
            splash(&win, "setMsg", &format!("啟動伺服器中…（{secs} 秒）"));
        }
        std::thread::sleep(Duration::from_millis(150));
    }
}

fn open_external(url: &Url) {
    // 只允許安全外部協議（擋掉 file://、ms-msdt: 等本機協議），交給預設瀏覽器
    if !matches!(url.scheme(), "http" | "https" | "mailto") {
        return;
    }
    let _ = Command::new("rundll32").args(["url.dll,FileProtocolHandler", url.as_str()]).creation_flags(CREATE_NO_WINDOW).spawn();
}

fn same_site(url: &Url, port: u16) -> bool {
    matches!(url.scheme(), "http" | "https")
        && matches!(url.host_str(), Some("127.0.0.1") | Some("localhost"))
        && url.port_or_known_default() == Some(port)
}

/// 網頁開新分頁（target=_blank、window.open）：同站開一個新的墨池視窗，外站交給預設瀏覽器
fn on_new_window(app: &AppHandle, url: Url, features: NewWindowFeatures) -> NewWindowResponse<Wry> {
    let port = port();
    if !(same_site(&url, port) || matches!(url.scheme(), "about" | "blob" | "data")) {
        open_external(&url);
        return NewWindowResponse::Deny;
    }
    let n = POPUPS.fetch_add(1, Ordering::Relaxed);
    let builder = WebviewWindowBuilder::new(app, format!("popup-{n}"), WebviewUrl::External("about:blank".parse().unwrap()))
        .window_features(features)
        .title("墨池");
    match configure(app, builder).build() {
        Ok(window) => {
            hook_fullscreen(&window);
            NewWindowResponse::Create { window }
        }
        Err(_) => {
            open_external(url.as_str());
            NewWindowResponse::Deny
        }
    }
}

/// 每個墨池視窗共用的設定
fn configure<'a>(app: &AppHandle, b: WebviewWindowBuilder<'a, Wry, AppHandle>) -> WebviewWindowBuilder<'a, Wry, AppHandle> {
    let app = app.clone();
    b.background_color(BG)
        // 拖圖片、檔案進來交給網頁處理（不攔下來）
        .disable_drag_drop_handler()
        // Ctrl+滾輪、Ctrl+加減號縮放，跟瀏覽器一樣
        .zoom_hotkeys_enabled(true)
        // 助手配牌「貼上」要讀剪貼簿
        .enable_clipboard_access()
        .devtools(true)
        .on_document_title_changed(|w, title| {
            let _ = w.set_title(if title.trim().is_empty() { "墨池" } else { &title });
        })
        .on_new_window(move |url, features| on_new_window(&app, url, features))
        // 更新小卡的按鈕、網頁報深淺色：攔下來自己處理，這頁不離開
        .on_navigation(|url| {
            if url.scheme() == "mochi-theme" {
                save_theme(url.host_str().unwrap_or_default());
                return false;
            }
            if url.scheme() == "mochi-update" {
                let what = url.host_str().unwrap_or_default().to_string();
                std::thread::spawn(move || on_update_action(&what));
                return false;
            }
            // 把電腦裡的檔案拖進視窗：網頁沒接住的話 WebView2 會整個視窗換成那個檔，沒有上一頁可按。
            // 網頁那邊已經擋了（web6/ui.js），這裡再擋一次。
            if url.scheme() == "file" {
                return false;
            }
            true
        })
        // 換頁（墨池、疊印台、卡冊、作品冊是不同頁）之後，小卡還在就再放一次
        .on_page_load(|w, payload| {
            if payload.event() == PageLoadEvent::Finished && w.label() == "main" && !same_site(payload.url(), port()) {
                SPLASH_READY.store(true, Ordering::Relaxed);
            }
            if payload.event() == PageLoadEvent::Finished && w.label() == "main" && same_site(payload.url(), port()) {
                if let Some(js) = ribbon_js() {
                    let _ = w.eval(js);
                }
            }
        })
}

/// 網頁要求全螢幕（看片、教學）時視窗跟著全螢幕；按 Esc 退出時跟著退
fn hook_fullscreen(win: &WebviewWindow) {
    let w = win.clone();
    let _ = win.with_webview(move |pv| unsafe {
        use webview2_com::ContainsFullScreenElementChangedEventHandler;
        let Ok(core) = pv.controller().CoreWebView2() else {
            return;
        };
        let handler = ContainsFullScreenElementChangedEventHandler::create(Box::new(move |sender, _| {
            if let Some(s) = sender {
                let mut on = windows::core::BOOL::default();
                s.ContainsFullScreenElement(&mut on)?;
                let w = w.clone();
                let on = on.as_bool();
                std::thread::spawn(move || {
                    let _ = w.set_fullscreen(on);
                });
            }
            Ok(())
        }));
        let mut token = 0i64;
        let _ = core.add_ContainsFullScreenElementChanged(&handler, &mut token);
    });
}

/// 主視窗正在顯示墨池（不是啟動畫面）
fn main_on_mochi() -> Option<WebviewWindow> {
    let w = APP.get()?.get_webview_window("main")?;
    let url = w.url().ok()?;
    same_site(&url, port()).then_some(w)
}

fn ribbon_js() -> Option<String> {
    RIBBON.lock().unwrap().as_ref().map(|state| RIBBON_JS.replace("__STATE__", state))
}

/// 換小卡的樣子，馬上畫到主視窗
fn set_ribbon(state: Option<serde_json::Value>) {
    *RIBBON.lock().unwrap() = state.map(|s| s.to_string());
    let Some(w) = main_on_mochi() else { return };
    let js = ribbon_js().unwrap_or_else(|| "globalThis.__mochiUpdate && globalThis.__mochiUpdate({phase:'hide'})".into());
    let _ = w.eval(js);
}

/// 背景看有沒有新版（只有安裝版會看；MOCHI_NO_UPDATE=1 不看）。開好幾秒後才看，不跟啟動搶。
fn check_update(app: AppHandle) {
    if installed_root().is_none() || std::env::var_os("MOCHI_NO_UPDATE").is_some() {
        return;
    }
    std::thread::sleep(Duration::from_secs(6));
    let found = tauri::async_runtime::block_on(async {
        // 測試用：MOCHI_UPDATE_URL 換一個更新清單的位置（要收本機 http，打包時另外打開
        // plugins.updater.dangerousInsecureTransportProtocol；正式版只認 https）
        let updater = match std::env::var("MOCHI_UPDATE_URL").ok().and_then(|u| u.parse::<Url>().ok()) {
            Some(url) => app.updater_builder().endpoints(vec![url]).ok()?.build().ok()?,
            None => app.updater().ok()?,
        };
        updater.check().await.ok().flatten()
    });
    if let Some(update) = found {
        let version = update.version.clone();
        *UPDATE.lock().unwrap() = Some(update);
        set_ribbon(Some(serde_json::json!({ "phase": "ready", "version": version })));
    }
}

static INSTALLING: Mutex<bool> = Mutex::new(false);

/// 小卡的按鈕：mochi-update://install、mochi-update://later
fn on_update_action(what: &str) {
    match what {
        "later" => set_ribbon(None),
        "install" => {
            let Some(update) = UPDATE.lock().unwrap().clone() else { return };
            {
                let mut busy = INSTALLING.lock().unwrap();
                if *busy {
                    return;
                }
                *busy = true;
            }
            let version = update.version.clone();
            set_ribbon(Some(serde_json::json!({ "phase": "downloading", "version": version })));
            std::thread::spawn(move || {
                let result = tauri::async_runtime::block_on(async {
                    let mut got: u64 = 0;
                    let mut shown: u64 = u64::MAX;
                    let bytes = update
                        .download(
                            |chunk, total| {
                                got += chunk as u64;
                                if let Some(total) = total.filter(|t| *t > 0) {
                                    let pct = (got * 100 / total).min(100);
                                    if pct != shown {
                                        shown = pct;
                                        set_ribbon(Some(serde_json::json!({ "phase": "downloading", "version": version, "pct": pct })));
                                    }
                                }
                            },
                            || {},
                        )
                        .await?;
                    set_ribbon(Some(serde_json::json!({ "phase": "installing", "version": version })));
                    // 先收掉伺服器（連它開的引擎）：安裝檔要換 app\ 裡的程式，python.exe 開著換不掉
                    std::thread::sleep(Duration::from_millis(400));
                    stop_server();
                    // Windows：開安裝檔（安靜模式，裝好自己重開墨池）後這個程式就結束
                    update.install(bytes)
                });
                if let Err(e) = result {
                    *INSTALLING.lock().unwrap() = false;
                    set_ribbon(Some(serde_json::json!({ "phase": "error", "msg": e.to_string() })));
                    // 伺服器可能已經收掉了：重新接上或再開一次
                    if let Some(w) = APP.get().and_then(|a| a.get_webview_window("main")) {
                        if !is_mochi(port()) {
                            boot(w);
                        }
                    }
                }
            });
        }
        _ => {}
    }
}

fn theme_file(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_local_data_dir().ok().map(|d| d.join("theme.txt"))
}

/// 上次網頁的深淺色（dark／light）；沒記過是 null，啟動畫面跟系統
fn load_theme(app: &AppHandle) -> Option<String> {
    let t = fs::read_to_string(theme_file(app)?).ok()?;
    let t = t.trim();
    matches!(t, "dark" | "light").then(|| t.to_string())
}

fn save_theme(t: &str) {
    if !matches!(t, "dark" | "light") {
        return;
    }
    let Some(path) = APP.get().and_then(theme_file) else { return };
    if fs::read_to_string(&path).ok().as_deref().map(str::trim) == Some(t) {
        return;
    }
    if let Some(dir) = path.parent() {
        let _ = fs::create_dir_all(dir);
    }
    let _ = fs::write(path, t);
}

fn stop_server() {
    if let Some(mut c) = SERVER.lock().unwrap().take() {
        let _ = c.kill();
        let _ = c.wait();
    }
}

fn main() {
    let app = tauri::Builder::default()
        // 要第一個掛：第二份一開就把參數交給這份、自己結束
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let handle = app.handle().clone();
            let _ = APP.set(handle.clone());
            let checker = handle.clone();
            std::thread::spawn(move || check_update(checker));
            let builder = WebviewWindowBuilder::new(&handle, "main", WebviewUrl::App("index.html".into()))
                .title("墨池")
                .inner_size(1440.0, 900.0)
                .min_inner_size(360.0, 480.0)
                // 啟動畫面角落顯示版本（網頁也讀得到：在桌面版裡）；上次網頁的深淺色（開場照它演）
                .initialization_script(format!(
                    "window.__MOCHI_DESKTOP = {}; window.__MOCHI_THEME = {};",
                    serde_json::json!(handle.package_info().version.to_string()),
                    serde_json::json!(load_theme(&handle))
                ))
                .center();
            let win = configure(&handle, builder).background_color(WATER).build()?;
            hook_fullscreen(&win);
            std::thread::spawn(move || boot(win));
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("墨池桌面版啟動失敗");
    app.run(|app, event| match event {
        // 主視窗關掉就整個結束（開原圖那些小視窗一起關）
        RunEvent::WindowEvent { label, event: WindowEvent::Destroyed, .. } if label == "main" => {
            app.exit(0);
        }
        RunEvent::Exit => stop_server(),
        _ => {}
    });
}
