// 啟動畫面（splash/）跟網頁用同一支開場（ink-intro.js）和同一個字型：編譯前從網頁那邊複製過來。
// 主 repo 在 ../web6，開源版在 ../web。複製出來的兩個檔不進版控（.gitignore）。
use std::fs;
use std::path::Path;

fn main() {
    let web = ["../web6", "../web"].into_iter().map(Path::new).find(|d| d.join("ink-intro.js").is_file());
    if let Some(web) = web {
        for (from, to) in [("ink-intro.js", "splash/ink-intro.js"), ("fonts/noto-serif-tc-film.woff2", "splash/noto-serif-tc-film.woff2")] {
            let src = web.join(from);
            println!("cargo:rerun-if-changed={}", src.display());
            if src.is_file() {
                let new = fs::read(&src).expect("read splash asset");
                if fs::read(to).ok().as_deref() != Some(&new[..]) {
                    fs::write(to, new).expect("copy splash asset");
                }
            }
        }
    }
    tauri_build::build()
}
