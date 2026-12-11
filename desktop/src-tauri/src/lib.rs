// Fabables（Tauri 版）のバックエンド。画面は snapshot を 1 回読んで描き、変更系のコマンドの後に読み直す。
#[macro_use]
mod err;
mod ai;
mod db;
mod library;
mod mesh;
mod sites;
mod tools;

use db::{now_ms, OrStr, R};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Deserialize;
use serde_json::{Map, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};
use tauri::{Manager, State};

pub struct AppState {
    db: Mutex<Connection>,
    root: PathBuf,
    cache: PathBuf,
    db_path: PathBuf,
}

impl AppState {
    fn db(&self) -> MutexGuard<'_, Connection> {
        self.db.lock().unwrap_or_else(|e| e.into_inner())
    }
}

type S<'a> = State<'a, Arc<AppState>>;

/// 重い処理はメインスレッドを塞がないよう別スレッドで。
async fn blocking<T: Send + 'static>(f: impl FnOnce() -> R<T> + Send + 'static) -> R<T> {
    tauri::async_runtime::spawn_blocking(f).await.s()?
}

fn tx<T>(conn: &mut Connection, f: impl FnOnce(&Connection) -> R<T>) -> R<T> {
    let t = conn.transaction().s()?;
    let out = f(&t)?;
    t.commit().s()?;
    Ok(out)
}

fn ids_sql(ids: &[i64]) -> String {
    ids.iter().map(|i| i.to_string()).collect::<Vec<_>>().join(",")
}

// ---------- 読み出し ----------

#[tauri::command]
fn snapshot(state: S) -> R<db::Snapshot> {
    db::snapshot(&state.db(), &state.root)
}

// ---------- モデル ----------

const MODEL_COLS: &[&str] = &[
    "name", "url", "designer", "notes", "nozzle", "layer_height", "infill", "perimeters", "material", "supports",
    "status", "printed_at", "rating", "thumbnail_file_name", "preview_color", "parent_id", "version_label",
];

#[tauri::command]
fn create_model(state: S, name: String) -> R<i64> {
    library::create_model(&state.db(), &state.root, &name)
}

#[tauri::command]
fn update_models(state: S, ids: Vec<i64>, fields: Map<String, Value>) -> R<()> {
    tx(&mut state.db(), |c| {
        for id in &ids {
            db::patch(c, "models", MODEL_COLS, *id, &fields)?;
        }
        Ok(())
    })
}

#[tauri::command]
fn delete_models(state: S, ids: Vec<i64>) -> R<()> {
    let c = state.db();
    for id in ids {
        library::delete_model(&c, &state.root, id)?;
    }
    Ok(())
}

/// 名前に "v2" を付けた新モデルを作り、URL・作者・推奨設定・タグを引き継ぐ。
#[tauri::command]
fn create_variant(state: S, id: i64) -> R<i64> {
    tx(&mut state.db(), |c| {
        let (name, count): (String, i64) = c
            .query_row("SELECT name, (SELECT COUNT(*) FROM models WHERE parent_id = ?1) FROM models WHERE id = ?1", [id], |r| Ok((r.get(0)?, r.get(1)?)))
            .s()?;
        let n = count + 2;
        let child = library::create_model(c, &state.root, &format!("{name} v{n}"))?;
        c.execute(
            "UPDATE models SET (version_label, parent_id, url, designer, nozzle, layer_height, infill, perimeters, material, supports) =
               (SELECT ?1, id, url, designer, nozzle, layer_height, infill, perimeters, material, supports FROM models WHERE id = ?2)
             WHERE id = ?3",
            params![format!("v{n}"), id, child],
        )
        .s()?;
        c.execute("INSERT INTO model_tags(model_id, tag_id) SELECT ?1, tag_id FROM model_tags WHERE model_id = ?2", params![child, id]).s()?;
        Ok(child)
    })
}

// ---------- タグ（表記ゆれの判定は画面側。ここは渡された ID で付け外しするだけ） ----------

#[tauri::command]
fn create_tag(state: S, name: String) -> R<i64> {
    let c = state.db();
    c.execute("INSERT INTO tags(name, created_at) VALUES (?1, ?2)", params![name, now_ms()]).s()?;
    Ok(c.last_insert_rowid())
}

#[tauri::command]
fn attach_tag(state: S, model_ids: Vec<i64>, tag_id: i64) -> R<()> {
    tx(&mut state.db(), |c| {
        for m in model_ids {
            c.execute("INSERT OR IGNORE INTO model_tags(model_id, tag_id) VALUES (?1, ?2)", params![m, tag_id]).s()?;
        }
        Ok(())
    })
}

#[tauri::command]
fn detach_tag(state: S, model_ids: Vec<i64>, tag_id: i64) -> R<()> {
    state.db().execute(&format!("DELETE FROM model_tags WHERE tag_id = ?1 AND model_id IN ({})", ids_sql(&model_ids)), [tag_id]).s()?;
    Ok(())
}

#[tauri::command]
fn rename_tag(state: S, id: i64, name: String) -> R<()> {
    state.db().execute("UPDATE tags SET name = ?1 WHERE id = ?2", params![name, id]).s()?;
    Ok(())
}

/// sources のモデルを target に付け替えてから sources を消す。
#[tauri::command]
fn merge_tags(state: S, sources: Vec<i64>, target: i64) -> R<()> {
    let sources: Vec<i64> = sources.into_iter().filter(|s| *s != target).collect();
    if sources.is_empty() {
        return Ok(());
    }
    tx(&mut state.db(), |c| {
        let list = ids_sql(&sources);
        c.execute(&format!("INSERT OR IGNORE INTO model_tags(model_id, tag_id) SELECT model_id, ?1 FROM model_tags WHERE tag_id IN ({list})"), [target]).s()?;
        c.execute(&format!("DELETE FROM tags WHERE id IN ({list})"), []).s()?;
        Ok(())
    })
}

#[tauri::command]
fn delete_tags(state: S, ids: Vec<i64>) -> R<()> {
    state.db().execute(&format!("DELETE FROM tags WHERE id IN ({})", ids_sql(&ids)), []).s()?;
    Ok(())
}

// ---------- コレクション ----------

#[tauri::command]
fn create_collection(state: S, name: String, parent_id: Option<i64>) -> R<i64> {
    let c = state.db();
    c.execute("INSERT INTO collections(name, created_at, parent_id) VALUES (?1, ?2, ?3)", params![name, now_ms(), parent_id]).s()?;
    Ok(c.last_insert_rowid())
}

#[tauri::command]
fn collection_models(state: S, id: i64, model_ids: Vec<i64>, add: bool) -> R<()> {
    tx(&mut state.db(), |c| {
        for m in model_ids {
            if add {
                c.execute("INSERT OR IGNORE INTO collection_models(collection_id, model_id) VALUES (?1, ?2)", params![id, m]).s()?;
            } else {
                c.execute("DELETE FROM collection_models WHERE collection_id = ?1 AND model_id = ?2", params![id, m]).s()?;
            }
        }
        Ok(())
    })
}

/// <コレクション>/<サブ…>/<モデル>/<models|gcode|images|files>/<ファイル> で ZIP にする。
#[tauri::command]
async fn export_collection(state: S<'_>, id: i64, dest: String) -> R<tools::ZipResult> {
    let entries = {
        let c = state.db();
        let mut entries = vec![];
        let root_name: String = c.query_row("SELECT name FROM collections WHERE id = ?1", [id], |r| r.get(0)).s()?;
        plan_zip(&c, &state.root, id, &[safe_zip(&root_name)], &mut entries)?;
        entries
    };
    blocking(move || tools::write_zip(&entries, Path::new(&dest))).await
}

fn safe_zip(name: &str) -> String {
    library::safe_name(name, "untitled", 100)
}

fn unique_in(name: String, used: &mut std::collections::HashSet<String>) -> String {
    let mut candidate = name.clone();
    let mut n = 2;
    while used.contains(&candidate.to_lowercase()) {
        candidate = format!("{name} {n}");
        n += 1;
    }
    used.insert(candidate.to_lowercase());
    candidate
}

fn plan_zip(c: &Connection, root: &Path, id: i64, dir: &[String], out: &mut Vec<tools::ZipEntry>) -> R<()> {
    let mut used = std::collections::HashSet::new();
    let children: Vec<(i64, String)> = {
        let mut st = c.prepare("SELECT id, name FROM collections WHERE parent_id = ?1 ORDER BY name COLLATE NOCASE").s()?;
        let r = st.query_map([id], |r| Ok((r.get(0)?, r.get(1)?))).s()?;
        r.collect::<rusqlite::Result<_>>().s()?
    };
    for (cid, name) in &children {
        let mut sub = dir.to_vec();
        sub.push(unique_in(safe_zip(name), &mut used));
        plan_zip(c, root, *cid, &sub, out)?;
    }
    let models: Vec<(i64, String, String)> = {
        let mut st = c
            .prepare("SELECT m.id, m.name, m.folder_name FROM collection_models cm JOIN models m ON m.id = cm.model_id WHERE cm.collection_id = ?1 ORDER BY m.name COLLATE NOCASE")
            .s()?;
        let r = st.query_map([id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).s()?;
        r.collect::<rusqlite::Result<_>>().s()?
    };
    for (mid, name, folder) in &models {
        let mut mdir = dir.to_vec();
        mdir.push(unique_in(safe_zip(name), &mut used));
        out.push(tools::ZipEntry { source: None, path: mdir.join("/") });
        let mut st = c.prepare("SELECT file_name, kind FROM files WHERE model_id = ?1").s()?;
        let files: Vec<(String, String)> = st.query_map([mid], |r| Ok((r.get(0)?, r.get(1)?))).s()?.collect::<rusqlite::Result<_>>().s()?;
        for (file, kind) in files {
            out.push(tools::ZipEntry {
                source: Some(library::file_path(root, Some(folder), &kind, &file)),
                path: format!("{}/{}/{}", mdir.join("/"), library::kind_folder(&kind), file),
            });
        }
    }
    if children.is_empty() && models.is_empty() {
        out.push(tools::ZipEntry { source: None, path: dir.join("/") });
    }
    Ok(())
}

// ---------- 汎用の行操作（プリンター・フィラメント・コレクション・ファイルのメモ） ----------

fn editable(table: &str) -> R<&'static [&'static str]> {
    Ok(match table {
        "printers" => &["name", "nozzle", "volumetric_speed", "notes"],
        "filaments" => &["brand", "material", "color_name", "color_hex", "spool_grams", "remaining_grams", "density", "notes"],
        "collections" => &["name", "parent_id"],
        "files" => &["note"],
        _ => return Err(format!("{table} is not editable")),
    })
}

#[tauri::command]
fn insert_row(state: S, table: String, fields: Map<String, Value>) -> R<i64> {
    if !matches!(table.as_str(), "printers" | "filaments") {
        return Err(format!("cannot insert into {table}"));
    }
    tx(&mut state.db(), |c| {
        // printers.name だけは既定値が無いので仮の名前を入れてから上書きする
        let sql = if table == "printers" { "INSERT INTO printers(name, created_at) VALUES ('プリンター', ?1)" } else { "INSERT INTO filaments(created_at) VALUES (?1)" };
        c.execute(sql, [now_ms()]).s()?;
        let id = c.last_insert_rowid();
        db::patch(c, &table, editable(&table)?, id, &fields)?;
        Ok(id)
    })
}

#[tauri::command]
fn update_row(state: S, table: String, id: i64, fields: Map<String, Value>) -> R<()> {
    db::patch(&state.db(), &table, editable(&table)?, id, &fields)
}

#[tauri::command]
fn delete_rows(state: S, table: String, ids: Vec<i64>) -> R<()> {
    if !matches!(table.as_str(), "printers" | "filaments" | "collections") {
        return Err(format!("cannot delete from {table}"));
    }
    state.db().execute(&format!("DELETE FROM {table} WHERE id IN ({})", ids_sql(&ids)), []).s()?;
    Ok(())
}

/// 使い切った（残 0）/ 新しいスプールに交換（満タンに）/ 同じものを追加（満タンの複製）
#[tauri::command]
fn filament_action(state: S, id: i64, action: String) -> R<Option<i64>> {
    let c = state.db();
    match action.as_str() {
        "empty" => c.execute("UPDATE filaments SET remaining_grams = 0 WHERE id = ?1", [id]).s()?,
        "refill" => c.execute("UPDATE filaments SET remaining_grams = spool_grams WHERE id = ?1", [id]).s()?,
        "duplicate" => {
            c.execute(
                "INSERT INTO filaments(brand, material, color_name, color_hex, spool_grams, remaining_grams, density, notes, created_at)
                 SELECT brand, material, color_name, color_hex, spool_grams, spool_grams, density, notes, ?2 FROM filaments WHERE id = ?1",
                params![id, now_ms()],
            )
            .s()?;
            return Ok(Some(c.last_insert_rowid()));
        }
        _ => return Err(format!("unknown action: {action}")),
    };
    Ok(None)
}

// ---------- 印刷記録（フィラメント残量の出し入れはここを通す） ----------

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RecordInput {
    id: Option<i64>,
    model_id: Option<i64>,
    date: i64,
    gcode_id: Option<i64>,
    printer_id: Option<i64>,
    filament_id: Option<i64>,
    grams: Option<f64>,
    seconds: Option<i64>,
    succeeded: bool,
    note: String,
}

fn return_filament(c: &Connection, record: i64) -> R<()> {
    c.execute(
        "UPDATE filaments SET remaining_grams = remaining_grams + (SELECT COALESCE(grams, 0) FROM records WHERE id = ?1)
         WHERE id = (SELECT filament_id FROM records WHERE id = ?1)",
        [record],
    )
    .s()?;
    Ok(())
}

/// 成功した印刷を記録したとき。印刷日は新しい方を残す。
fn mark_printed(c: &Connection, model: i64, date: i64) -> R<()> {
    c.execute("UPDATE models SET status = 'printed', printed_at = MAX(COALESCE(printed_at, ?2), ?2) WHERE id = ?1", params![model, date]).s()?;
    Ok(())
}

#[tauri::command]
fn save_record(state: S, record: RecordInput) -> R<i64> {
    tx(&mut state.db(), |c| {
        let id = match record.id {
            Some(id) => {
                // 元の消費分をいったん戻す
                return_filament(c, id)?;
                id
            }
            None => {
                c.execute("INSERT INTO records(date, model_id) VALUES (?1, ?2)", params![record.date, record.model_id]).s()?;
                c.last_insert_rowid()
            }
        };
        let grams = record.grams.filter(|g| *g > 0.0);
        let seconds = record.seconds.filter(|s| *s > 0);
        c.execute(
            "UPDATE records SET date=?1, gcode_id=?2, printer_id=?3, filament_id=?4, grams=?5, seconds=?6, succeeded=?7, note=?8 WHERE id=?9",
            params![record.date, record.gcode_id, record.printer_id, record.filament_id, grams, seconds, record.succeeded, record.note, id],
        )
        .s()?;
        c.execute(
            "UPDATE filaments SET remaining_grams = remaining_grams - ?1 WHERE id = ?2",
            params![grams.unwrap_or(0.0), record.filament_id],
        )
        .s()?;
        if record.succeeded {
            let model: Option<i64> = c.query_row("SELECT model_id FROM records WHERE id = ?1", [id], |r| r.get(0)).s()?;
            if let Some(m) = model {
                mark_printed(c, m, record.date)?;
            }
        }
        Ok(id)
    })
}

#[tauri::command]
fn delete_records(state: S, ids: Vec<i64>) -> R<()> {
    tx(&mut state.db(), |c| {
        for id in ids {
            return_filament(c, id)?;
            c.execute("DELETE FROM records WHERE id = ?1", [id]).s()?;
        }
        Ok(())
    })
}

// ---------- ファイル ----------

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", rename_all_fields = "camelCase", tag = "kind")]
enum ImportTarget {
    Auto,
    Model { model_id: i64 },
    Loose,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct ImportOutcome {
    model_id: Option<i64>,
    added: usize,
}

#[tauri::command]
async fn import_paths(state: S<'_>, paths: Vec<String>, target: ImportTarget) -> R<ImportOutcome> {
    let st = state.inner().clone();
    blocking(move || {
        let paths: Vec<PathBuf> = paths.into_iter().map(PathBuf::from).collect();
        let target = match target {
            ImportTarget::Auto => library::Target::Auto,
            ImportTarget::Model { model_id } => library::Target::Model(model_id),
            ImportTarget::Loose => library::Target::Loose,
        };
        let mut c = st.db();
        let r = tx(&mut c, |c| library::import(c, &st.root, &paths, target))?;
        Ok(ImportOutcome { model_id: r.model_id, added: r.added })
    })
    .await
}

#[tauri::command]
fn move_files(state: S, ids: Vec<i64>, to: Option<i64>) -> R<()> {
    let c = state.db();
    for id in ids {
        library::move_file(&c, &state.root, id, to)?;
    }
    Ok(())
}

#[tauri::command]
fn delete_files(state: S, ids: Vec<i64>) -> R<()> {
    let c = state.db();
    for id in ids {
        library::delete_file(&c, &state.root, id)?;
    }
    Ok(())
}

// ---------- 3D ----------

#[tauri::command]
async fn load_mesh(path: String) -> R<tauri::ipc::Response> {
    blocking(move || Ok(tauri::ipc::Response::new(mesh::encode(&mesh::load(Path::new(&path))?)))).await
}

fn file_stamp(p: &Path) -> Option<(i64, i64)> {
    let m = std::fs::metadata(p).ok()?;
    let mtime = m.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?.as_secs() as i64;
    Some((m.len() as i64, mtime))
}

/// 寸法・三角形数・体積。結果はファイルの大きさと更新時刻で DB にキャッシュする。
#[tauri::command]
async fn mesh_stats(state: S<'_>, paths: Vec<String>) -> R<HashMap<String, Option<mesh::Stats>>> {
    let st = state.inner().clone();
    blocking(move || {
        use rayon::prelude::*;
        let mut out: HashMap<String, Option<mesh::Stats>> = HashMap::new();
        let mut todo = vec![];
        {
            let c = st.db();
            for p in paths {
                let Some((size, mtime)) = file_stamp(Path::new(&p)) else {
                    out.insert(p, None);
                    continue;
                };
                let hit = c
                    .query_row(
                        "SELECT volume, sx, sy, sz, triangles FROM mesh_cache WHERE path = ?1 AND size = ?2 AND mtime = ?3",
                        params![p, size, mtime],
                        |r| Ok(mesh::Stats { volume: r.get(0)?, size: [r.get(1)?, r.get(2)?, r.get(3)?], triangles: r.get(4)? }),
                    )
                    .optional()
                    .s()?;
                match hit {
                    Some(s) => {
                        out.insert(p, Some(s));
                    }
                    None => todo.push((p, size, mtime)),
                }
            }
        }
        let computed: Vec<(String, i64, i64, Option<mesh::Stats>)> = todo
            .into_par_iter()
            .map(|(p, size, mtime)| {
                let s = mesh::supported(Path::new(&p)).then(|| mesh::load(Path::new(&p)).ok().map(|parts| mesh::stats(&parts))).flatten();
                (p, size, mtime, s)
            })
            .collect();
        let c = st.db();
        for (p, size, mtime, s) in computed {
            if let Some(s) = s {
                c.execute(
                    "INSERT OR REPLACE INTO mesh_cache(path, size, mtime, volume, sx, sy, sz, triangles) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",
                    params![p, size, mtime, s.volume, s.size[0], s.size[1], s.size[2], s.triangles],
                )
                .s()?;
            }
            out.insert(p, s);
        }
        Ok(out)
    })
    .await
}

// ---------- 重複 ----------

#[tauri::command]
async fn scan_duplicates(state: S<'_>) -> R<Vec<Vec<i64>>> {
    let files: Vec<(i64, PathBuf, i64)> = {
        let snap = db::snapshot(&state.db(), &state.root)?;
        snap.files.into_iter().map(|f| (f.id, PathBuf::from(f.path), f.size)).collect()
    };
    blocking(move || Ok(tools::duplicate_groups(files))).await
}

// ---------- Web から取り込み ----------

#[tauri::command]
async fn fetch_page(url: String) -> R<sites::PageInfo> {
    sites::fetch(&url).await
}

/// 配布ページの画像をモデルに足す。set_thumbnail なら表紙にする。
#[tauri::command]
async fn import_page_image(state: S<'_>, model_id: i64, urls: Vec<String>, set_thumbnail: bool) -> R<()> {
    let tmp = sites::download_image(&urls).await?;
    let st = state.inner().clone();
    blocking(move || {
        let mut c = st.db();
        let res = tx(&mut c, |c| {
            library::import(c, &st.root, std::slice::from_ref(&tmp), library::Target::Model(model_id))?;
            if set_thumbnail {
                let name: String = c.query_row("SELECT file_name FROM files WHERE id = last_insert_rowid()", [], |r| r.get(0)).s()?;
                c.execute("UPDATE models SET thumbnail_file_name = ?1 WHERE id = ?2", params![name, model_id]).s()?;
            }
            Ok(())
        });
        let _ = std::fs::remove_dir_all(tmp.parent().unwrap());
        res
    })
    .await
}

// ---------- サムネイル ----------

#[tauri::command]
async fn image_thumb(state: S<'_>, path: String, max: u32) -> R<String> {
    let cache = state.cache.clone();
    blocking(move || Ok(tools::image_thumb(&cache, Path::new(&path), max)?.to_string_lossy().into_owned())).await
}

#[derive(serde::Serialize)]
struct ThumbSlot {
    path: String,
    exists: bool,
}

#[tauri::command]
fn model_thumb(state: S, path: String, color: String) -> ThumbSlot {
    let p = tools::model_thumb_path(&state.cache, Path::new(&path), &color);
    ThumbSlot { exists: p.exists(), path: p.to_string_lossy().into_owned() }
}

#[tauri::command]
fn save_model_thumb(state: S, request: tauri::ipc::Request<'_>) -> R<()> {
    let target = request.headers().get("x-path").and_then(|v| v.to_str().ok()).ok_or("missing x-path header")?;
    let target = percent_decode(target);
    // キャッシュの外へは書かせない
    if !Path::new(&target).starts_with(&state.cache) {
        return Err("invalid destination".into());
    }
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err("missing image body".into()) };
    tools::save_bytes(Path::new(&target), bytes)
}

fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = vec![];
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 3 <= b.len() {
            if let Some(v) = std::str::from_utf8(&b[i + 1..i + 3]).ok().and_then(|h| u8::from_str_radix(h, 16).ok()) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

// ---------- OS 連携 ----------

#[tauri::command]
fn reveal(path: String) -> R<()> {
    tauri_plugin_opener::reveal_item_in_dir(path).s()
}

#[tauri::command]
fn open_path(path: String) -> R<()> {
    tauri_plugin_opener::open_path(path, None::<&str>).s()
}

#[tauri::command]
fn open_url(url: String) -> R<()> {
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err(err!("url.httpOnly"));
    }
    tauri_plugin_opener::open_url(url, None::<&str>).s()
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct SlicerStatus {
    installed: bool,
    export_dir: Option<String>,
}

#[tauri::command]
async fn flash_studio_status() -> R<SlicerStatus> {
    blocking(|| Ok(SlicerStatus { installed: tools::flash_studio_installed(), export_dir: tools::flash_studio_export_dir() })).await
}

#[tauri::command]
fn flash_studio_open(paths: Vec<String>) -> R<()> {
    tools::open_in_flash_studio(&paths.into_iter().map(PathBuf::from).collect::<Vec<_>>())
}

// ---------- アプリ情報 ----------

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct AppInfo {
    root: String,
    db_path: String,
    platform: &'static str,
}

#[tauri::command]
fn app_info(state: S) -> AppInfo {
    AppInfo {
        root: state.root.to_string_lossy().into_owned(),
        db_path: state.db_path.to_string_lossy().into_owned(),
        platform: std::env::consts::OS,
    }
}

/// OS の言語（"ja-JP" など）。WebView の navigator.language はアプリのローカライズ設定に引きずられるので、OS から直接読む。
#[tauri::command]
fn system_locale() -> Option<String> {
    sys_locale::get_locale()
}

// ---------- 起動 ----------

fn setup(app: &tauri::App) -> R<()> {
    // FABABLES_HOME を指定すると、ライブラリ・DB・キャッシュをすべてその下に置く（スクショ用のデモなど。普段のデータには触れない）
    let (data, cache, root) = match std::env::var_os("FABABLES_HOME") {
        Some(home) => {
            let home = PathBuf::from(home);
            // 画像とサムネイルを asset プロトコルで読めるように（tauri.conf.json の scope は ~/Fabables と $APPCACHE だけ）
            app.asset_protocol_scope().allow_directory(&home, true).s()?;
            (home.clone(), home.join("cache"), home.join("library"))
        }
        None => (
            app.path().app_data_dir().s()?,
            app.path().app_cache_dir().s()?,
            dirs::home_dir().ok_or("home directory not found")?.join("Fabables"),
        ),
    };
    std::fs::create_dir_all(&root).s()?;
    let db_path = data.join("fabables.sqlite");
    let conn = db::open(&db_path)?;
    let _ = library::reclassify(&conn, &root);
    let _ = library::adopt_untracked(&conn, &root);
    app.manage(Arc::new(AppState { db: Mutex::new(conn), root, cache, db_path }));
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_drag::init())
        .setup(|app| setup(app).map_err(|e| e.into()))
        .invoke_handler(tauri::generate_handler![
            snapshot,
            create_model,
            update_models,
            delete_models,
            create_variant,
            create_tag,
            attach_tag,
            detach_tag,
            rename_tag,
            merge_tags,
            delete_tags,
            create_collection,
            collection_models,
            export_collection,
            insert_row,
            update_row,
            delete_rows,
            filament_action,
            save_record,
            delete_records,
            import_paths,
            move_files,
            delete_files,
            load_mesh,
            mesh_stats,
            scan_duplicates,
            fetch_page,
            import_page_image,
            image_thumb,
            model_thumb,
            save_model_thumb,
            reveal,
            open_path,
            open_url,
            flash_studio_status,
            flash_studio_open,
            app_info,
            system_locale,
            ai::ai_status,
            ai::ai_set_key,
            ai::ai_suggest_tags,
            ai::ai_tag_cleanup,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod real_data {
    // 実データでの確認用（cargo test -- --ignored）。アプリの DB はコピーしてから開く（元は変えない）。
    #[test]
    #[ignore]
    fn parse_real_library() {
        let home = dirs::home_dir().unwrap();
        let src = home.join("Library/Application Support/dev.karuhi.fabables-desktop/fabables.sqlite");
        let tmp = std::env::temp_dir().join(format!("fab-check-{}.sqlite", crate::db::now_ms()));
        std::fs::copy(&src, &tmp).expect("アプリの DB が見つかりません");
        let wal = src.with_extension("sqlite-wal");
        if wal.exists() { std::fs::copy(&wal, tmp.with_extension("sqlite-wal")).unwrap(); }
        let c = crate::db::open(&tmp).unwrap();
        let root = home.join("Fabables");
        let snap = crate::db::snapshot(&c, &root).unwrap();
        let missing = snap.files.iter().filter(|f| !std::path::Path::new(&f.path).exists()).count();
        println!("files {} missing {}", snap.files.len(), missing);
        let mut ok = 0;
        let mut bad = vec![];
        let t = std::time::Instant::now();
        for f in snap.files.iter().filter(|f| f.kind == "model" && crate::mesh::supported(std::path::Path::new(&f.path))) {
            match crate::mesh::load(std::path::Path::new(&f.path)) {
                Ok(p) => { let s = crate::mesh::stats(&p); ok += 1; if ok <= 5 { println!("{} parts={} vol={:.0} size={:?}", f.file_name, p.len(), s.volume, s.size) } }
                Err(e) => bad.push(format!("{}: {e}", f.file_name)),
            }
        }
        println!("meshes ok {ok} bad {:?} in {:?}", bad, t.elapsed());
        let g: Vec<_> = snap.files.iter().filter(|f| f.kind == "gcode").take(5).map(|f| (f.file_name.clone(), f.print_time.clone(), f.filament.clone(), crate::library::read_gcode_header(std::path::Path::new(&f.path)))).collect();
        println!("gcode {:?}", g);
        let _ = std::fs::remove_file(tmp.with_extension("sqlite-wal"));
        let _ = std::fs::remove_file(tmp);
    }
}
