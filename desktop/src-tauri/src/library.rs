// ~/Fabables 以下のファイル操作。フォルダ構成は <作品>/<models|gcode|images|files>/、作品なしの G-Code は _gcode/。
use crate::db::{now_ms, OrStr, R};
use regex::Regex;
use rusqlite::{params, Connection, OptionalExtension};
use std::fs;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

pub const LOOSE_FOLDER: &str = "_gcode";

pub fn kind_folder(kind: &str) -> &'static str {
    match kind {
        "model" => "models",
        "gcode" => "gcode",
        "image" => "images",
        _ => "files",
    }
}

/// ファイル名から種類を決める。Orca 系の "xxx.gcode.3mf" はスライス済みなので G-Code 扱い。
pub fn kind_of(name: &str) -> &'static str {
    let lower = name.to_lowercase();
    if lower.ends_with(".gcode.3mf") {
        return "gcode";
    }
    match Path::new(&lower).extension().and_then(|e| e.to_str()).unwrap_or("") {
        "stl" | "3mf" | "obj" | "step" | "stp" | "amf" | "ply" => "model",
        "gcode" | "gx" | "g" | "bgcode" => "gcode",
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "heic" => "image",
        _ => "other",
    }
}

pub fn file_path(root: &Path, folder: Option<&str>, kind: &str, name: &str) -> PathBuf {
    match folder {
        Some(f) => root.join(f).join(kind_folder(kind)).join(name),
        None => root.join(LOOSE_FOLDER).join(name),
    }
}

fn dir_for(root: &Path, folder: Option<&str>, kind: &str) -> PathBuf {
    match folder {
        Some(f) => root.join(f).join(kind_folder(kind)),
        None => root.join(LOOSE_FOLDER),
    }
}

/// フォルダ名に使える名前にする。区切り文字や Windows で使えない文字を "-" に、先頭の "." を "_" に。
pub fn safe_name(name: &str, fallback: &str, max_len: usize) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| if matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') || c.is_control() { '-' } else { c })
        .collect();
    let mut s = cleaned.trim().trim_end_matches('.').to_string();
    if let Some(rest) = s.strip_prefix('.') {
        s = format!("_{rest}");
    }
    if s.is_empty() {
        return fallback.to_string();
    }
    s.chars().take(max_len).collect()
}

/// 同名があれば "名前 2.stl" のように番号を付ける。
pub fn unique_path(dir: &Path, name: &str) -> PathBuf {
    let candidate = dir.join(name);
    if !candidate.exists() {
        return candidate;
    }
    let p = Path::new(name);
    let stem = p.file_stem().and_then(|s| s.to_str()).unwrap_or(name);
    let ext = p.extension().and_then(|s| s.to_str());
    (2..)
        .map(|n| dir.join(match ext {
            Some(e) => format!("{stem} {n}.{e}"),
            None => format!("{stem} {n}"),
        }))
        .find(|c| !c.exists())
        .unwrap()
}

/// "Raspberry Pi 4 case - 5211613.zip" → ("Raspberry Pi 4 case", Some("5211613"))
pub fn guess_name(path: &Path) -> (String, Option<String>) {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| Regex::new(r"^(.+?)\s*-\s*(\d{4,})$").unwrap());
    let base = path.file_stem().and_then(|s| s.to_str()).unwrap_or("新しいモデル").to_string();
    match re.captures(&base) {
        Some(c) => (c[1].to_string(), Some(c[2].to_string())),
        None => (base, None),
    }
}

// ---------- 作成・取り込み ----------

pub fn create_model(conn: &Connection, root: &Path, name: &str) -> R<i64> {
    let folder = unique_path(root, &safe_name(name, "model", 80));
    fs::create_dir_all(&folder).s()?;
    let folder_name = folder.file_name().unwrap().to_string_lossy().into_owned();
    conn.execute(
        "INSERT INTO models(name, folder_name, created_at) VALUES (?1, ?2, ?3)",
        params![name, folder_name, now_ms()],
    )
    .s()?;
    Ok(conn.last_insert_rowid())
}

/// zip は一時フォルダへ展開、フォルダは再帰で中身を列挙。隠しファイルと __MACOSX は除く。
fn expand(path: &Path, temps: &mut Vec<PathBuf>) -> Vec<PathBuf> {
    if path.is_dir() {
        let mut out = vec![];
        let mut stack = vec![path.to_path_buf()];
        while let Some(dir) = stack.pop() {
            let Ok(entries) = fs::read_dir(&dir) else { continue };
            let mut entries: Vec<_> = entries.flatten().map(|e| e.path()).collect();
            entries.sort();
            for p in entries {
                let name = p.file_name().and_then(|s| s.to_str()).unwrap_or("");
                if name.starts_with('.') || name == "__MACOSX" {
                    continue;
                }
                if p.is_dir() {
                    stack.push(p);
                } else {
                    out.push(p);
                }
            }
        }
        return out;
    }
    if path.extension().and_then(|e| e.to_str()).map(|e| e.eq_ignore_ascii_case("zip")).unwrap_or(false) {
        let tmp = std::env::temp_dir().join(format!("fabables-{}", now_ms() ^ (temps.len() as i64)));
        if unzip(path, &tmp).is_ok() {
            temps.push(tmp.clone());
            return expand(&tmp, temps);
        }
    }
    if path.is_file() {
        vec![path.to_path_buf()]
    } else {
        vec![]
    }
}

fn unzip(zip_path: &Path, dest: &Path) -> R<()> {
    let file = fs::File::open(zip_path).s()?;
    let mut archive = zip::ZipArchive::new(file).s()?;
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).s()?;
        // zip の中に ../ などがあっても展開先の外に出さない
        let Some(rel) = entry.enclosed_name() else { continue };
        let out = dest.join(rel);
        if entry.is_dir() {
            fs::create_dir_all(&out).s()?;
        } else {
            if let Some(p) = out.parent() {
                fs::create_dir_all(p).s()?;
            }
            let mut f = fs::File::create(&out).s()?;
            std::io::copy(&mut entry, &mut f).s()?;
        }
    }
    Ok(())
}

pub enum Target {
    /// G-Code だけなら作品なし、それ以外は新しい作品を作る（ウィンドウへのドロップ）
    Auto,
    Model(i64),
    /// 作品なしの G-Code だけ（G-Code 画面）
    Loose,
}

pub struct ImportResult {
    pub model_id: Option<i64>,
    pub added: usize,
}

fn model_folder(conn: &Connection, id: i64) -> R<String> {
    conn.query_row("SELECT folder_name FROM models WHERE id = ?1", [id], |r| r.get(0)).s()
}

pub fn import(conn: &Connection, root: &Path, paths: &[PathBuf], target: Target) -> R<ImportResult> {
    let mut temps = vec![];
    let sources: Vec<PathBuf> = paths.iter().flat_map(|p| expand(p, &mut temps)).collect();
    let result = (|| {
        if sources.is_empty() {
            return Ok(ImportResult { model_id: None, added: 0 });
        }
        let model_id = match target {
            Target::Model(id) => Some(id),
            Target::Loose => None,
            Target::Auto if sources.iter().all(|s| kind_of(&s.to_string_lossy()) == "gcode") => None,
            Target::Auto => {
                let (name, printables_id) = guess_name(&paths[0]);
                let id = create_model(conn, root, &name)?;
                if let Some(pid) = printables_id {
                    conn.execute("UPDATE models SET url = ?1 WHERE id = ?2", params![format!("https://www.printables.com/model/{pid}"), id]).s()?;
                }
                Some(id)
            }
        };
        let only_gcode = matches!(target, Target::Loose);
        let mut added = 0;
        for src in &sources {
            let name = src.file_name().and_then(|s| s.to_str()).unwrap_or("file");
            let kind = kind_of(name);
            if only_gcode && kind != "gcode" {
                continue;
            }
            import_file(conn, root, src, model_id, kind)?;
            added += 1;
        }
        Ok(ImportResult { model_id, added })
    })();
    for t in temps {
        let _ = fs::remove_dir_all(t);
    }
    result
}

fn import_file(conn: &Connection, root: &Path, src: &Path, model_id: Option<i64>, kind: &str) -> R<()> {
    let folder = model_id.map(|id| model_folder(conn, id)).transpose()?;
    let dir = dir_for(root, folder.as_deref(), kind);
    fs::create_dir_all(&dir).s()?;
    let name = src.file_name().and_then(|s| s.to_str()).unwrap_or("file");
    let dest = unique_path(&dir, name);
    fs::copy(src, &dest).s()?;
    let size = fs::metadata(&dest).map(|m| m.len() as i64).unwrap_or(0);
    let (print_time, filament) = if kind == "gcode" { read_gcode_header(&dest) } else { (None, None) };
    conn.execute(
        "INSERT INTO files(model_id, file_name, kind, size, added_at, print_time, filament) VALUES (?1,?2,?3,?4,?5,?6,?7)",
        params![model_id, dest.file_name().unwrap().to_string_lossy(), kind, size, now_ms(), print_time, filament],
    )
    .s()?;
    if kind == "gcode" {
        if let Some(id) = model_id {
            mark_sliced_if_todo(conn, id)?;
        }
    }
    Ok(())
}

/// G-Code が入ったら、明示的に「未印刷」にしていた作品を「スライス済み」に進める。
fn mark_sliced_if_todo(conn: &Connection, id: i64) -> R<()> {
    conn.execute("UPDATE models SET status = 'sliced' WHERE id = ?1 AND status = 'todo'", [id]).s()?;
    Ok(())
}

// ---------- 移動・削除 ----------

struct FileInfo {
    model_id: Option<i64>,
    name: String,
    kind: String,
}

fn file_info(conn: &Connection, id: i64) -> R<FileInfo> {
    conn.query_row("SELECT model_id, file_name, kind FROM files WHERE id = ?1", [id], |r| {
        Ok(FileInfo { model_id: r.get(0)?, name: r.get(1)?, kind: r.get(2)? })
    })
    .s()
}

pub fn path_of_file(conn: &Connection, root: &Path, id: i64) -> R<PathBuf> {
    let f = file_info(conn, id)?;
    let folder = f.model_id.map(|m| model_folder(conn, m)).transpose()?;
    Ok(file_path(root, folder.as_deref(), &f.kind, &f.name))
}

/// ファイルを別の作品（None なら作品なし）へ移す。ディスク上も移動する。
pub fn move_file(conn: &Connection, root: &Path, id: i64, to: Option<i64>) -> R<()> {
    let f = file_info(conn, id)?;
    if f.model_id == to {
        return Ok(());
    }
    let source = path_of_file(conn, root, id)?;
    let folder = to.map(|m| model_folder(conn, m)).transpose()?;
    let dir = dir_for(root, folder.as_deref(), &f.kind);
    fs::create_dir_all(&dir).s()?;
    let dest = unique_path(&dir, &f.name);
    move_path(&source, &dest)?;
    conn.execute(
        "UPDATE files SET model_id = ?1, file_name = ?2 WHERE id = ?3",
        params![to, dest.file_name().unwrap().to_string_lossy(), id],
    )
    .s()?;
    if f.kind == "gcode" {
        if let Some(m) = to {
            mark_sliced_if_todo(conn, m)?;
        }
    }
    Ok(())
}

/// rename できない（別ボリューム）ときはコピーしてから消す。
fn move_path(from: &Path, to: &Path) -> R<()> {
    if fs::rename(from, to).is_ok() {
        return Ok(());
    }
    fs::copy(from, to).s()?;
    fs::remove_file(from).s()
}

/// ゴミ箱へ。見つからないファイルは DB からだけ消す。
pub fn trash_path(path: &Path) -> R<()> {
    if path.exists() {
        trash::delete(path).s()?;
    }
    Ok(())
}

pub fn delete_file(conn: &Connection, root: &Path, id: i64) -> R<()> {
    trash_path(&path_of_file(conn, root, id)?)?;
    conn.execute("DELETE FROM files WHERE id = ?1", [id]).s()?;
    Ok(())
}

pub fn delete_model(conn: &Connection, root: &Path, id: i64) -> R<()> {
    let folder = model_folder(conn, id)?;
    trash_path(&root.join(folder))?;
    conn.execute("DELETE FROM models WHERE id = ?1", [id]).s()?;
    Ok(())
}

/// 判定規則が変わって種類が合わなくなったファイルを、正しいフォルダへ移して付け直す。
pub fn reclassify(conn: &Connection, root: &Path) -> R<usize> {
    let rows: Vec<(i64, i64, String, String, String)> = {
        let mut st = conn
            .prepare("SELECT f.id, f.model_id, f.file_name, f.kind, m.folder_name FROM files f JOIN models m ON m.id = f.model_id")
            .s()?;
        let r = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))).s()?;
        r.collect::<rusqlite::Result<_>>().s()?
    };
    let mut changed = 0;
    for (id, _model, name, kind, folder) in rows {
        let right = kind_of(&name);
        if right == kind {
            continue;
        }
        let source = file_path(root, Some(&folder), &kind, &name);
        let dir = dir_for(root, Some(&folder), right);
        if fs::create_dir_all(&dir).is_err() {
            continue;
        }
        let dest = unique_path(&dir, &name);
        if move_path(&source, &dest).is_err() {
            continue;
        }
        conn.execute(
            "UPDATE files SET kind = ?1, file_name = ?2 WHERE id = ?3",
            params![right, dest.file_name().unwrap().to_string_lossy(), id],
        )
        .s()?;
        changed += 1;
    }
    Ok(changed)
}

/// ディスクにあるのに DB に無いファイル（Finder で直接入れたもの）を見つけて登録する。
pub fn adopt_untracked(conn: &Connection, root: &Path) -> R<usize> {
    let models: Vec<(i64, String)> = {
        let mut st = conn.prepare("SELECT id, folder_name FROM models").s()?;
        let r = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?))).s()?;
        r.collect::<rusqlite::Result<_>>().s()?
    };
    let mut adopted = 0;
    for (id, folder) in models {
        for sub in ["models", "gcode", "images", "files"] {
            let dir = root.join(&folder).join(sub);
            let Ok(entries) = fs::read_dir(&dir) else { continue };
            for e in entries.flatten() {
                let p = e.path();
                let name = e.file_name().to_string_lossy().into_owned();
                if !p.is_file() || name.starts_with('.') {
                    continue;
                }
                let kind = kind_of(&name);
                if kind_folder(kind) != sub {
                    continue;
                }
                let known: Option<i64> = conn
                    .query_row("SELECT id FROM files WHERE model_id = ?1 AND file_name = ?2", params![id, name], |r| r.get(0))
                    .optional()
                    .s()?;
                if known.is_some() {
                    continue;
                }
                let size = e.metadata().map(|m| m.len() as i64).unwrap_or(0);
                let (pt, fil) = if kind == "gcode" { read_gcode_header(&p) } else { (None, None) };
                conn.execute(
                    "INSERT INTO files(model_id, file_name, kind, size, added_at, print_time, filament) VALUES (?1,?2,?3,?4,?5,?6,?7)",
                    params![id, name, kind, size, now_ms(), pt, fil],
                )
                .s()?;
                adopted += 1;
            }
        }
    }
    Ok(adopted)
}

// ---------- G-Code ヘッダ ----------

/// スライサーが埋めるコメントから印刷時間とフィラメント量を拾う（Orca / Prusa / Bambu / Cura）。
pub fn read_gcode_header(path: &Path) -> (Option<String>, Option<String>) {
    const CHUNK: u64 = 256 * 1024;
    let Ok(mut f) = fs::File::open(path) else { return (None, None) };
    let len = f.metadata().map(|m| m.len()).unwrap_or(0);
    let mut head = vec![];
    let _ = (&mut f).take(CHUNK).read_to_end(&mut head);
    let mut text = String::from_utf8_lossy(&head).into_owned();
    if len > CHUNK && f.seek(SeekFrom::Start(len - CHUNK)).is_ok() {
        let mut tail = vec![];
        let _ = f.take(CHUNK).read_to_end(&mut tail);
        text.push('\n');
        text.push_str(&String::from_utf8_lossy(&tail));
    }
    parse_gcode_header(&text)
}

fn value_of(line: &str) -> Option<String> {
    let i = line.rfind(['=', ':'])?;
    let v = line[i + 1..].trim();
    (!v.is_empty()).then(|| v.to_string())
}

pub fn parse_gcode_header(text: &str) -> (Option<String>, Option<String>) {
    let (mut time, mut fil) = (None, None);
    for raw in text.lines() {
        let line = raw.trim();
        if !line.starts_with(';') {
            continue;
        }
        let lower = line.to_lowercase();
        if time.is_none() {
            if lower.contains("estimated printing time") || lower.contains("model printing time") {
                time = value_of(line);
            } else if let Some(rest) = lower.strip_prefix(";time:") {
                if let Ok(s) = rest.trim().parse::<i64>() {
                    time = Some(short_duration(s));
                }
            }
        }
        if fil.is_none() {
            if lower.contains("filament used [g]") || lower.contains("total filament weight") || lower.contains("total filament used [g]") {
                fil = value_of(line).map(|v| format!("{v} g"));
            } else if lower.starts_with(";filament used:") {
                fil = value_of(line);
            }
        }
        if time.is_some() && fil.is_some() {
            break;
        }
    }
    (time, fil)
}

pub fn short_duration(s: i64) -> String {
    let (h, m) = (s / 3600, s % 3600 / 60);
    if h > 0 { format!("{h}h {m}m") } else { format!("{m}m") }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gcode_headers() {
        let orca = "; estimated printing time (normal mode) = 1h 7m 46s\n; total filament used [g] = 22.14\n";
        assert_eq!(parse_gcode_header(orca), (Some("1h 7m 46s".into()), Some("22.14 g".into())));
        let cura = ";TIME:3725\n;Filament used: 1.2m\n";
        assert_eq!(parse_gcode_header(cura), (Some("1h 2m".into()), Some("1.2m".into())));
    }

    #[test]
    fn kinds_and_names() {
        assert_eq!(kind_of("a.gcode.3mf"), "gcode");
        assert_eq!(kind_of("A.STL"), "model");
        assert_eq!(kind_of("x.webp"), "image");
        assert_eq!(guess_name(Path::new("/t/Raspberry Pi 4 case - 5211613.zip")), ("Raspberry Pi 4 case".into(), Some("5211613".into())));
        assert_eq!(safe_name(".hidden/a:b", "m", 80), "_hidden-a-b");
    }
}
