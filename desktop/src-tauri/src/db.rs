// SQLite の DB（スキーマ・全件の読み出し・共通ヘルパー）。
// 素の SQLite なので Mac / Windows で同じファイル形式になる。
use rusqlite::{params, Connection};
use serde::Serialize;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

pub type R<T> = Result<T, String>;

pub trait OrStr<T> {
    fn s(self) -> R<T>;
}
impl<T, E: std::fmt::Display> OrStr<T> for Result<T, E> {
    fn s(self) -> R<T> {
        self.map_err(|e| e.to_string())
    }
}

pub fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

const SCHEMA: &str = r#"
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS models (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  url TEXT NOT NULL DEFAULT '',
  designer TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  nozzle TEXT NOT NULL DEFAULT '',
  layer_height TEXT NOT NULL DEFAULT '',
  infill TEXT NOT NULL DEFAULT '',
  perimeters TEXT NOT NULL DEFAULT '',
  material TEXT NOT NULL DEFAULT '',
  supports TEXT NOT NULL DEFAULT '',
  folder_name TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  status TEXT,
  printed_at INTEGER,
  rating INTEGER,
  thumbnail_file_name TEXT,
  preview_color TEXT,
  parent_id INTEGER REFERENCES models(id) ON DELETE SET NULL,
  version_label TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS files (
  id INTEGER PRIMARY KEY,
  model_id INTEGER REFERENCES models(id) ON DELETE CASCADE,
  file_name TEXT NOT NULL,
  kind TEXT NOT NULL,
  size INTEGER NOT NULL DEFAULT 0,
  added_at INTEGER NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  print_time TEXT,
  filament TEXT
);
CREATE INDEX IF NOT EXISTS files_model ON files(model_id);
CREATE TABLE IF NOT EXISTS tags (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS model_tags (
  model_id INTEGER NOT NULL REFERENCES models(id) ON DELETE CASCADE,
  tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (model_id, tag_id)
);
CREATE TABLE IF NOT EXISTS collections (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  parent_id INTEGER REFERENCES collections(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS collection_models (
  collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  model_id INTEGER NOT NULL REFERENCES models(id) ON DELETE CASCADE,
  PRIMARY KEY (collection_id, model_id)
);
CREATE TABLE IF NOT EXISTS printers (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  nozzle TEXT NOT NULL DEFAULT '0.4mm',
  volumetric_speed REAL NOT NULL DEFAULT 10,
  notes TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS filaments (
  id INTEGER PRIMARY KEY,
  brand TEXT NOT NULL DEFAULT '',
  material TEXT NOT NULL DEFAULT 'PLA',
  color_name TEXT NOT NULL DEFAULT '',
  color_hex TEXT NOT NULL DEFAULT '#FF8C40',
  spool_grams REAL NOT NULL DEFAULT 1000,
  remaining_grams REAL NOT NULL DEFAULT 1000,
  density REAL NOT NULL DEFAULT 1.24,
  notes TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS records (
  id INTEGER PRIMARY KEY,
  date INTEGER NOT NULL,
  model_id INTEGER REFERENCES models(id) ON DELETE CASCADE,
  gcode_id INTEGER REFERENCES files(id) ON DELETE SET NULL,
  printer_id INTEGER REFERENCES printers(id) ON DELETE SET NULL,
  filament_id INTEGER REFERENCES filaments(id) ON DELETE SET NULL,
  grams REAL,
  seconds INTEGER,
  succeeded INTEGER NOT NULL DEFAULT 1,
  note TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS mesh_cache (
  path TEXT PRIMARY KEY,
  size INTEGER NOT NULL,
  mtime INTEGER NOT NULL,
  volume REAL NOT NULL,
  sx REAL NOT NULL, sy REAL NOT NULL, sz REAL NOT NULL,
  triangles INTEGER NOT NULL
);
-- 以前あった設定テーブル（使わなくなった）
DROP TABLE IF EXISTS settings;
"#;

pub fn open(path: &Path) -> R<Connection> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).s()?;
    }
    let conn = Connection::open(path).s()?;
    conn.execute_batch("PRAGMA journal_mode = WAL;").s()?;
    conn.execute_batch(SCHEMA).s()?;
    Ok(conn)
}

// ---------- 全件の読み出し（画面はこれ 1 回で描く） ----------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelRow {
    pub id: i64,
    pub name: String,
    pub url: String,
    pub designer: String,
    pub notes: String,
    pub nozzle: String,
    pub layer_height: String,
    pub infill: String,
    pub perimeters: String,
    pub material: String,
    pub supports: String,
    pub folder_name: String,
    pub created_at: i64,
    pub status: Option<String>,
    pub printed_at: Option<i64>,
    pub rating: Option<i64>,
    pub thumbnail_file_name: Option<String>,
    pub preview_color: Option<String>,
    pub parent_id: Option<i64>,
    pub version_label: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileRow {
    pub id: i64,
    pub model_id: Option<i64>,
    pub file_name: String,
    pub kind: String,
    pub size: i64,
    pub added_at: i64,
    pub note: String,
    pub print_time: Option<String>,
    pub filament: Option<String>,
    /// ディスク上の絶対パス（画面からの表示・ドラッグ用）
    pub path: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TagRow {
    pub id: i64,
    pub name: String,
    pub created_at: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CollectionRow {
    pub id: i64,
    pub name: String,
    pub created_at: i64,
    pub parent_id: Option<i64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrinterRow {
    pub id: i64,
    pub name: String,
    pub nozzle: String,
    pub volumetric_speed: f64,
    pub notes: String,
    pub created_at: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FilamentRow {
    pub id: i64,
    pub brand: String,
    pub material: String,
    pub color_name: String,
    pub color_hex: String,
    pub spool_grams: f64,
    pub remaining_grams: f64,
    pub density: f64,
    pub notes: String,
    pub created_at: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordRow {
    pub id: i64,
    pub date: i64,
    pub model_id: Option<i64>,
    pub gcode_id: Option<i64>,
    pub printer_id: Option<i64>,
    pub filament_id: Option<i64>,
    pub grams: Option<f64>,
    pub seconds: Option<i64>,
    pub succeeded: bool,
    pub note: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub root: String,
    pub models: Vec<ModelRow>,
    pub files: Vec<FileRow>,
    pub tags: Vec<TagRow>,
    pub model_tags: Vec<(i64, i64)>,
    pub collections: Vec<CollectionRow>,
    pub collection_models: Vec<(i64, i64)>,
    pub printers: Vec<PrinterRow>,
    pub filaments: Vec<FilamentRow>,
    pub records: Vec<RecordRow>,
}

fn all<T, F>(conn: &Connection, sql: &str, f: F) -> R<Vec<T>>
where
    F: FnMut(&rusqlite::Row<'_>) -> rusqlite::Result<T>,
{
    let mut st = conn.prepare(sql).s()?;
    let rows = st.query_map([], f).s()?;
    rows.collect::<rusqlite::Result<Vec<T>>>().s()
}

pub fn snapshot(conn: &Connection, root: &Path) -> R<Snapshot> {
    let models = all(conn, "SELECT id,name,url,designer,notes,nozzle,layer_height,infill,perimeters,material,supports,folder_name,created_at,status,printed_at,rating,thumbnail_file_name,preview_color,parent_id,version_label FROM models ORDER BY created_at DESC", |r| {
        Ok(ModelRow {
            id: r.get(0)?, name: r.get(1)?, url: r.get(2)?, designer: r.get(3)?, notes: r.get(4)?,
            nozzle: r.get(5)?, layer_height: r.get(6)?, infill: r.get(7)?, perimeters: r.get(8)?,
            material: r.get(9)?, supports: r.get(10)?, folder_name: r.get(11)?, created_at: r.get(12)?,
            status: r.get(13)?, printed_at: r.get(14)?, rating: r.get(15)?, thumbnail_file_name: r.get(16)?,
            preview_color: r.get(17)?, parent_id: r.get(18)?, version_label: r.get(19)?,
        })
    })?;
    let folders: std::collections::HashMap<i64, String> = models.iter().map(|m| (m.id, m.folder_name.clone())).collect();
    let files = all(conn, "SELECT id,model_id,file_name,kind,size,added_at,note,print_time,filament FROM files ORDER BY added_at", |r| {
        Ok(FileRow {
            id: r.get(0)?, model_id: r.get(1)?, file_name: r.get(2)?, kind: r.get(3)?, size: r.get(4)?,
            added_at: r.get(5)?, note: r.get(6)?, print_time: r.get(7)?, filament: r.get(8)?, path: String::new(),
        })
    })?
    .into_iter()
    .map(|mut f| {
        let folder = f.model_id.and_then(|id| folders.get(&id)).map(String::as_str);
        f.path = crate::library::file_path(root, folder, &f.kind, &f.file_name).to_string_lossy().into_owned();
        f
    })
    .collect();
    Ok(Snapshot {
        root: root.to_string_lossy().into_owned(),
        models,
        files,
        tags: all(conn, "SELECT id,name,created_at FROM tags", |r| Ok(TagRow { id: r.get(0)?, name: r.get(1)?, created_at: r.get(2)? }))?,
        model_tags: all(conn, "SELECT model_id, tag_id FROM model_tags", |r| Ok((r.get(0)?, r.get(1)?)))?,
        collections: all(conn, "SELECT id,name,created_at,parent_id FROM collections", |r| {
            Ok(CollectionRow { id: r.get(0)?, name: r.get(1)?, created_at: r.get(2)?, parent_id: r.get(3)? })
        })?,
        collection_models: all(conn, "SELECT collection_id, model_id FROM collection_models", |r| Ok((r.get(0)?, r.get(1)?)))?,
        printers: all(conn, "SELECT id,name,nozzle,volumetric_speed,notes,created_at FROM printers ORDER BY created_at", |r| {
            Ok(PrinterRow { id: r.get(0)?, name: r.get(1)?, nozzle: r.get(2)?, volumetric_speed: r.get(3)?, notes: r.get(4)?, created_at: r.get(5)? })
        })?,
        filaments: all(conn, "SELECT id,brand,material,color_name,color_hex,spool_grams,remaining_grams,density,notes,created_at FROM filaments ORDER BY created_at", |r| {
            Ok(FilamentRow {
                id: r.get(0)?, brand: r.get(1)?, material: r.get(2)?, color_name: r.get(3)?, color_hex: r.get(4)?,
                spool_grams: r.get(5)?, remaining_grams: r.get(6)?, density: r.get(7)?, notes: r.get(8)?, created_at: r.get(9)?,
            })
        })?,
        records: all(conn, "SELECT id,date,model_id,gcode_id,printer_id,filament_id,grams,seconds,succeeded,note FROM records ORDER BY date DESC", |r| {
            Ok(RecordRow {
                id: r.get(0)?, date: r.get(1)?, model_id: r.get(2)?, gcode_id: r.get(3)?, printer_id: r.get(4)?,
                filament_id: r.get(5)?, grams: r.get(6)?, seconds: r.get(7)?, succeeded: r.get::<_, i64>(8)? != 0, note: r.get(9)?,
            })
        })?,
    })
}

/// 画面から来る「列名 → 値」の更新を、許可した列だけ反映する。
pub fn patch(conn: &Connection, table: &str, allowed: &[&str], id: i64, fields: &serde_json::Map<String, serde_json::Value>) -> R<()> {
    for (key, value) in fields {
        let col = to_snake(key);
        if !allowed.contains(&col.as_str()) {
            return Err(format!("{table}.{col} is not editable"));
        }
        let sql = format!("UPDATE {table} SET {col} = ?1 WHERE id = ?2");
        match value {
            serde_json::Value::Null => conn.execute(&sql, params![rusqlite::types::Null, id]),
            serde_json::Value::Bool(b) => conn.execute(&sql, params![*b as i64, id]),
            serde_json::Value::Number(n) if n.is_i64() => conn.execute(&sql, params![n.as_i64(), id]),
            serde_json::Value::Number(n) => conn.execute(&sql, params![n.as_f64(), id]),
            serde_json::Value::String(s) => conn.execute(&sql, params![s, id]),
            _ => return Err(format!("invalid value for {col}")),
        }
        .s()?;
    }
    Ok(())
}

fn to_snake(s: &str) -> String {
    let mut out = String::new();
    for c in s.chars() {
        if c.is_ascii_uppercase() {
            out.push('_');
            out.push(c.to_ascii_lowercase());
        } else {
            out.push(c);
        }
    }
    out
}
