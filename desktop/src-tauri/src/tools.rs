// 重い処理の寄せ集め: 重複検出（SHA-256）、コレクションの ZIP 書き出し、画像サムネイル、スライサー連携。
use crate::db::{OrStr, R};
use rayon::prelude::*;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

// ---------- 重複 ----------

/// 同じサイズの組だけ中身を比べる。返すのは同じ内容のファイル ID の組。
pub fn duplicate_groups(files: Vec<(i64, PathBuf, i64)>) -> Vec<Vec<i64>> {
    let mut by_size: HashMap<i64, Vec<(i64, PathBuf)>> = HashMap::new();
    for (id, path, size) in files {
        if size > 0 {
            by_size.entry(size).or_default().push((id, path));
        }
    }
    let candidates: Vec<(i64, PathBuf)> = by_size.into_values().filter(|v| v.len() > 1).flatten().collect();
    let hashed: Vec<(i64, [u8; 32])> = candidates.par_iter().filter_map(|(id, p)| hash(p).map(|h| (*id, h))).collect();
    let mut by_hash: HashMap<[u8; 32], Vec<i64>> = HashMap::new();
    for (id, h) in hashed {
        by_hash.entry(h).or_default().push(id);
    }
    by_hash.into_values().filter(|v| v.len() > 1).collect()
}

fn hash(path: &Path) -> Option<[u8; 32]> {
    let mut f = fs::File::open(path).ok()?;
    let mut h = Sha256::new();
    let mut buf = vec![0u8; 1 << 20];
    loop {
        let n = f.read(&mut buf).ok()?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
    }
    Some(h.finalize().into())
}

// ---------- ZIP 書き出し ----------

/// ZIP に入れる 1 項目。source が None ならフォルダだけ作る。
pub struct ZipEntry {
    pub source: Option<PathBuf>,
    pub path: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ZipResult {
    pub file_count: usize,
    pub missing: usize,
}

pub fn write_zip(entries: &[ZipEntry], dest: &Path) -> R<ZipResult> {
    let tmp = dest.with_extension("zip.part");
    let file = fs::File::create(&tmp).s()?;
    let mut zip = zip::ZipWriter::new(file);
    // 3D データやG-Code は縮むが、画像や 3MF は既に圧縮済みなので格納だけ
    let deflate = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    let store = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    let (mut count, mut missing) = (0, 0);
    let mut dirs = HashSet::new();
    for e in entries {
        match &e.source {
            None => {
                if dirs.insert(e.path.clone()) {
                    zip.add_directory(format!("{}/", e.path), store).s()?;
                }
            }
            Some(src) => {
                let Ok(mut f) = fs::File::open(src) else {
                    missing += 1;
                    continue;
                };
                let lower = e.path.to_lowercase();
                let packed = [".3mf", ".zip", ".png", ".jpg", ".jpeg", ".webp", ".gif", ".heic", ".bgcode"].iter().any(|x| lower.ends_with(x));
                zip.start_file(&e.path, if packed { store } else { deflate }).s()?;
                std::io::copy(&mut f, &mut zip).s()?;
                count += 1;
            }
        }
    }
    zip.finish().s()?.flush().s()?;
    fs::rename(&tmp, dest).s()?;
    Ok(ZipResult { file_count: count, missing })
}

// ---------- 画像サムネイル ----------

/// 縮小した JPEG をキャッシュに置いてそのパスを返す。元が更新されたら作り直す。
pub fn image_thumb(cache: &Path, src: &Path, max: u32) -> R<PathBuf> {
    let meta = fs::metadata(src).s()?;
    let mtime = meta.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs()).unwrap_or(0);
    let mut h = Sha256::new();
    h.update(src.to_string_lossy().as_bytes());
    h.update(mtime.to_le_bytes());
    h.update(meta.len().to_le_bytes());
    h.update(max.to_le_bytes());
    let key: String = h.finalize().iter().take(12).map(|b| format!("{b:02x}")).collect();
    let dest = cache.join("images").join(format!("{key}.jpg"));
    if dest.exists() {
        return Ok(dest);
    }
    fs::create_dir_all(dest.parent().unwrap()).s()?;
    let img = image::open(src).map_err(|e| err!("image.unreadable", detail = e))?;
    let small = if img.width() > max || img.height() > max { img.thumbnail(max, max) } else { img };
    small.to_rgb8().save_with_format(&dest, image::ImageFormat::Jpeg).s()?;
    Ok(dest)
}

/// 3D モデルのサムネイル（画面側で three.js が描いた PNG）の置き場所。キーはファイルの場所・更新時刻・色。
pub fn model_thumb_path(cache: &Path, src: &Path, color: &str) -> PathBuf {
    let meta = fs::metadata(src).ok();
    let mtime = meta.as_ref().and_then(|m| m.modified().ok()).and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_secs()).unwrap_or(0);
    let mut h = Sha256::new();
    h.update(src.to_string_lossy().as_bytes());
    h.update(mtime.to_le_bytes());
    h.update(color.as_bytes());
    let key: String = h.finalize().iter().take(12).map(|b| format!("{b:02x}")).collect();
    cache.join("models").join(format!("{key}.png"))
}

pub fn save_bytes(dest: &Path, bytes: &[u8]) -> R<()> {
    fs::create_dir_all(dest.parent().unwrap()).s()?;
    fs::write(dest, bytes).s()
}

// ---------- スライサー（Flash Studio = Orca-Flashforge） ----------

fn orca_conf() -> Option<PathBuf> {
    if cfg!(target_os = "macos") {
        dirs::home_dir().map(|h| h.join("Library/Application Support/Orca-Flashforge/Orca-Flashforge.conf"))
    } else {
        dirs::config_dir().map(|d| d.join("Orca-Flashforge/Orca-Flashforge.conf"))
    }
}

/// Flash Studio が最後に書き出したフォルダ（設定ファイルの last_export_path）。
pub fn flash_studio_export_dir() -> Option<String> {
    let text = fs::read_to_string(orca_conf()?).ok()?;
    let v: serde_json::Value = serde_json::from_str(&text).ok()?;
    let p = v["app"]["last_export_path"].as_str()?;
    (!p.is_empty()).then(|| p.to_string())
}

#[cfg(target_os = "windows")]
fn flash_studio_exe() -> Option<PathBuf> {
    let candidates = [
        std::env::var("ProgramFiles").ok().map(|p| PathBuf::from(p).join("Flashforge/Flash Studio/flash-studio.exe")),
        std::env::var("ProgramFiles").ok().map(|p| PathBuf::from(p).join("Orca-Flashforge/orca-flashforge.exe")),
    ];
    candidates.into_iter().flatten().find(|p| p.exists())
}

pub fn flash_studio_installed() -> bool {
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("mdfind")
            .arg("kMDItemCFBundleIdentifier == 'com.flashforge.orca-flashforge'")
            .output()
            .map(|o| !o.stdout.is_empty())
            .unwrap_or(false)
    }
    #[cfg(target_os = "windows")]
    {
        flash_studio_exe().is_some()
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        false
    }
}

/// モデルファイルを Flash Studio で開く（複数ならまとめて 1 プロジェクトに読み込まれる）。
pub fn open_in_flash_studio(paths: &[PathBuf]) -> R<()> {
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open").arg("-b").arg("com.flashforge.orca-flashforge").args(paths).spawn().s()?;
        Ok(())
    }
    #[cfg(target_os = "windows")]
    {
        let exe = flash_studio_exe().ok_or_else(|| err!("flashStudio.notFound"))?;
        std::process::Command::new(exe).args(paths).spawn().s()?;
        Ok(())
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = paths;
        Err(err!("unsupportedOs"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_duplicates() {
        let dir = std::env::temp_dir().join(format!("fab-dupe-{}", crate::db::now_ms()));
        fs::create_dir_all(&dir).unwrap();
        let w = |n: &str, s: &str| {
            let p = dir.join(n);
            fs::write(&p, s).unwrap();
            p
        };
        let (a, b, c) = (w("a", "hello"), w("b", "hello"), w("c", "world"));
        let groups = duplicate_groups(vec![(1, a, 5), (2, b, 5), (3, c, 5)]);
        assert_eq!(groups.len(), 1);
        let mut g = groups[0].clone();
        g.sort();
        assert_eq!(g, vec![1, 2]);
        fs::remove_dir_all(dir).unwrap();
    }
}
