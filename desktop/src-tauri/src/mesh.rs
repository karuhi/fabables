// STL / 3MF / OBJ / PLY を三角形の座標列にする。プレビュー（three.js へバイナリで渡す）と体積計算で共有する。
use crate::db::{OrStr, R};
use quick_xml::events::{BytesStart, Event};
use std::collections::HashMap;
use std::fs;
use std::io::Read;
use std::path::Path;

pub struct Part {
    pub name: String,
    /// 三角形ごとに 9 個（a.xyz, b.xyz, c.xyz）
    pub tris: Vec<f32>,
}

#[derive(serde::Serialize, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub struct Stats {
    pub size: [f64; 3],
    pub triangles: i64,
    /// mm³。閉じていないメッシュでは不正確。
    pub volume: f64,
}

pub fn supported(path: &Path) -> bool {
    let lower = path.to_string_lossy().to_lowercase();
    !lower.ends_with(".gcode.3mf") && ["stl", "3mf", "obj", "ply"].iter().any(|e| lower.ends_with(&format!(".{e}")))
}

pub fn load(path: &Path) -> R<Vec<Part>> {
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
    let parts = match ext.as_str() {
        "stl" => vec![Part { name: String::new(), tris: stl(&fs::read(path).s()?)? }],
        "3mf" => three_mf(path)?,
        "obj" => vec![Part { name: String::new(), tris: obj(&fs::read_to_string(path).s()?) }],
        "ply" => vec![Part { name: String::new(), tris: ply(&fs::read(path).s()?)? }],
        _ => return Err(err!("mesh.unsupported", ext = ext)),
    };
    let parts: Vec<Part> = parts.into_iter().filter(|p| !p.tris.is_empty()).collect();
    if parts.is_empty() {
        return Err(err!("mesh.empty"));
    }
    Ok(parts)
}

pub fn stats(parts: &[Part]) -> Stats {
    let (mut lo, mut hi) = ([f64::INFINITY; 3], [f64::NEG_INFINITY; 3]);
    let mut volume = 0.0;
    let mut triangles = 0;
    for p in parts {
        for t in p.tris.chunks_exact(9) {
            let v: [[f64; 3]; 3] = std::array::from_fn(|i| std::array::from_fn(|k| t[i * 3 + k] as f64));
            for p in &v {
                for k in 0..3 {
                    lo[k] = lo[k].min(p[k]);
                    hi[k] = hi[k].max(p[k]);
                }
            }
            // 原点との符号付き四面体体積の総和
            let [a, b, c] = v;
            let cross = [b[1] * c[2] - b[2] * c[1], b[2] * c[0] - b[0] * c[2], b[0] * c[1] - b[1] * c[0]];
            volume += (a[0] * cross[0] + a[1] * cross[1] + a[2] * cross[2]) / 6.0;
            triangles += 1;
        }
    }
    let size = if triangles == 0 { [0.0; 3] } else { std::array::from_fn(|k| hi[k] - lo[k]) };
    Stats { size, triangles, volume: volume.abs() }
}

/// [パーツ数 u32] 続けてパーツごとに [名前長 u32][名前 UTF-8][4 バイト境界まで 0 埋め][三角形数 u32][f32 × 9 × 三角形数]（リトルエンディアン）
pub fn encode(parts: &[Part]) -> Vec<u8> {
    let total: usize = parts.iter().map(|p| p.tris.len() * 4 + p.name.len() + 16).sum();
    let mut out = Vec::with_capacity(total + 4);
    out.extend((parts.len() as u32).to_le_bytes());
    for p in parts {
        out.extend((p.name.len() as u32).to_le_bytes());
        out.extend(p.name.as_bytes());
        while out.len() % 4 != 0 {
            out.push(0);
        }
        out.extend(((p.tris.len() / 9) as u32).to_le_bytes());
        for f in &p.tris {
            out.extend(f.to_le_bytes());
        }
    }
    out
}

// ---------- STL ----------

fn stl(data: &[u8]) -> R<Vec<f32>> {
    if data.len() >= 84 {
        let n = u32::from_le_bytes(data[80..84].try_into().unwrap()) as usize;
        if 84 + n * 50 == data.len() {
            let mut tris = Vec::with_capacity(n * 9);
            for i in 0..n {
                let base = 84 + i * 50 + 12; // 法線は読み飛ばす
                for k in 0..9 {
                    let o = base + k * 4;
                    tris.push(f32::from_le_bytes(data[o..o + 4].try_into().unwrap()));
                }
            }
            return Ok(tris);
        }
    }
    // ASCII
    let text = String::from_utf8_lossy(data);
    let mut tris = vec![];
    for line in text.lines() {
        let mut it = line.split_whitespace();
        if it.next() == Some("vertex") {
            for _ in 0..3 {
                tris.push(it.next().and_then(|s| s.parse().ok()).unwrap_or(0.0));
            }
        }
    }
    tris.truncate(tris.len() / 9 * 9);
    if tris.is_empty() {
        return Err(err!("mesh.broken", format = "STL"));
    }
    Ok(tris)
}

// ---------- OBJ ----------

fn obj(text: &str) -> Vec<f32> {
    let mut verts: Vec<[f32; 3]> = vec![];
    let mut tris = vec![];
    for line in text.lines() {
        let mut it = line.split_whitespace();
        match it.next() {
            Some("v") => {
                let c: Vec<f32> = it.take(3).map(|s| s.parse().unwrap_or(0.0)).collect();
                if c.len() == 3 {
                    verts.push([c[0], c[1], c[2]]);
                }
            }
            Some("f") => {
                // "1/2/3" の先頭だけ。負の番号は末尾からの相対。多角形は扇形に分割。
                let idx: Vec<usize> = it
                    .filter_map(|s| s.split('/').next()?.parse::<i64>().ok())
                    .filter_map(|i| if i < 0 { verts.len().checked_sub((-i) as usize) } else { (i as usize).checked_sub(1) })
                    .collect();
                for k in 1..idx.len().saturating_sub(1) {
                    for &i in &[idx[0], idx[k], idx[k + 1]] {
                        tris.extend(verts.get(i).copied().unwrap_or_default());
                    }
                }
            }
            _ => {}
        }
    }
    tris
}

// ---------- PLY ----------

fn ply(data: &[u8]) -> R<Vec<f32>> {
    let header_end = data.windows(10).position(|w| w == b"end_header").ok_or_else(|| err!("mesh.broken", format = "PLY"))?;
    let header = String::from_utf8_lossy(&data[..header_end]);
    let mut body = &data[header_end + 10..];
    while let Some((&c, rest)) = body.split_first() {
        if c == b'\n' || c == b'\r' {
            body = rest;
            if c == b'\n' {
                break;
            }
        } else {
            break;
        }
    }
    let mut format = "ascii";
    let mut n_vert = 0usize;
    let mut n_face = 0usize;
    let mut vprops: Vec<String> = vec![]; // 頂点の各プロパティの型
    let (mut xi, mut yi, mut zi) = (0, 1, 2);
    let mut face_types = ("uchar".to_string(), "int".to_string());
    let mut element = "";
    for line in header.lines() {
        let w: Vec<&str> = line.split_whitespace().collect();
        match w.as_slice() {
            ["format", f, ..] => format = if f.contains("binary_little") { "le" } else if f.contains("binary_big") { "be" } else { "ascii" },
            ["element", "vertex", n] => { element = "vertex"; n_vert = n.parse().unwrap_or(0) }
            ["element", "face", n] => { element = "face"; n_face = n.parse().unwrap_or(0) }
            ["element", ..] => element = "other",
            ["property", "list", ct, it, _] if element == "face" => face_types = (ct.to_string(), it.to_string()),
            ["property", t, name] if element == "vertex" => {
                match *name { "x" => xi = vprops.len(), "y" => yi = vprops.len(), "z" => zi = vprops.len(), _ => {} }
                vprops.push(t.to_string());
            }
            _ => {}
        }
    }
    let mut verts = Vec::with_capacity(n_vert);
    let mut tris = vec![];
    if format == "ascii" {
        let text = String::from_utf8_lossy(body);
        let mut lines = text.lines();
        for _ in 0..n_vert {
            let v: Vec<f32> = lines.next().unwrap_or("").split_whitespace().map(|s| s.parse().unwrap_or(0.0)).collect();
            verts.push([v.get(xi).copied().unwrap_or(0.0), v.get(yi).copied().unwrap_or(0.0), v.get(zi).copied().unwrap_or(0.0)]);
        }
        for _ in 0..n_face {
            let v: Vec<usize> = lines.next().unwrap_or("").split_whitespace().skip(1).filter_map(|s| s.parse().ok()).collect();
            fan(&v, &verts, &mut tris);
        }
        return Ok(tris);
    }
    let be = format == "be";
    let mut r = Bin { data: body, pos: 0, be };
    for _ in 0..n_vert {
        let mut v = [0f32; 3];
        for (i, t) in vprops.iter().enumerate() {
            let x = r.num(t).ok_or_else(|| err!("mesh.broken", format = "PLY"))? as f32;
            if i == xi { v[0] = x } else if i == yi { v[1] = x } else if i == zi { v[2] = x }
        }
        verts.push(v);
    }
    for _ in 0..n_face {
        let n = r.num(&face_types.0).ok_or_else(|| err!("mesh.broken", format = "PLY"))? as usize;
        let idx: Vec<usize> = (0..n).filter_map(|_| r.num(&face_types.1).map(|x| x as usize)).collect();
        fan(&idx, &verts, &mut tris);
    }
    Ok(tris)
}

fn fan(idx: &[usize], verts: &[[f32; 3]], tris: &mut Vec<f32>) {
    for k in 1..idx.len().saturating_sub(1) {
        for &i in &[idx[0], idx[k], idx[k + 1]] {
            tris.extend(verts.get(i).copied().unwrap_or_default());
        }
    }
}

struct Bin<'a> {
    data: &'a [u8],
    pos: usize,
    be: bool,
}

impl Bin<'_> {
    fn take<const N: usize>(&mut self) -> Option<[u8; N]> {
        let b: [u8; N] = self.data.get(self.pos..self.pos + N)?.try_into().ok()?;
        self.pos += N;
        Some(if self.be { let mut r = b; r.reverse(); r } else { b })
    }
    fn num(&mut self, t: &str) -> Option<f64> {
        Some(match t {
            "char" | "int8" => i8::from_le_bytes(self.take()?) as f64,
            "uchar" | "uint8" => u8::from_le_bytes(self.take()?) as f64,
            "short" | "int16" => i16::from_le_bytes(self.take()?) as f64,
            "ushort" | "uint16" => u16::from_le_bytes(self.take()?) as f64,
            "int" | "int32" => i32::from_le_bytes(self.take()?) as f64,
            "uint" | "uint32" => u32::from_le_bytes(self.take()?) as f64,
            "float" | "float32" => f32::from_le_bytes(self.take()?) as f64,
            "double" | "float64" => f64::from_le_bytes(self.take()?),
            _ => return None,
        })
    }
}

// ---------- 3MF ----------
// メッシュ・コンポーネント（Production 拡張の p:path による別ファイル参照を含む）・build の transform に対応。

const ROOT: &str = "3D/3dmodel.model";

/// 3MF の行列。v' = L·v + t（L[r][c] = m[c*3 + r]）
#[derive(Clone, Copy)]
struct Affine {
    l: [[f64; 3]; 3],
    t: [f64; 3],
}

impl Affine {
    const ID: Affine = Affine { l: [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]], t: [0.0; 3] };

    fn parse(s: Option<&str>) -> Affine {
        let m: Vec<f64> = s.unwrap_or("").split_whitespace().filter_map(|x| x.parse().ok()).collect();
        if m.len() != 12 {
            return Affine::ID;
        }
        Affine { l: std::array::from_fn(|r| std::array::from_fn(|c| m[c * 3 + r])), t: [m[9], m[10], m[11]] }
    }

    /// self ∘ child（先に child を当てる）
    fn then(&self, child: &Affine) -> Affine {
        let l = std::array::from_fn(|r| std::array::from_fn(|c| (0..3).map(|k| self.l[r][k] * child.l[k][c]).sum()));
        let t = std::array::from_fn(|r| (0..3).map(|k| self.l[r][k] * child.t[k]).sum::<f64>() + self.t[r]);
        Affine { l, t }
    }

    fn apply(&self, v: [f32; 3]) -> [f32; 3] {
        std::array::from_fn(|r| (self.l[r][0] * v[0] as f64 + self.l[r][1] * v[1] as f64 + self.l[r][2] * v[2] as f64 + self.t[r]) as f32)
    }
}

#[derive(Clone)]
struct Component {
    object: String,
    path: Option<String>,
    transform: Affine,
}

#[derive(Default)]
struct Object {
    name: String,
    vertices: Vec<[f32; 3]>,
    triangles: Vec<[usize; 3]>,
    components: Vec<Component>,
}

#[derive(Default)]
struct ModelFile {
    objects: HashMap<String, Object>,
    items: Vec<Component>,
}

fn three_mf(path: &Path) -> R<Vec<Part>> {
    let mut archive = zip::ZipArchive::new(fs::File::open(path).s()?).s()?;
    let mut files: HashMap<String, ModelFile> = HashMap::new();
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).s()?;
        // 名前を読めないエントリ（サムネイルなど）は飛ばす。1 つのせいで 3MF 全体を落とさない
        let Ok(raw) = entry.name() else { continue };
        let name = raw.trim_start_matches('/').to_string();
        if !name.to_lowercase().ends_with(".model") {
            continue;
        }
        let mut data = vec![];
        entry.read_to_end(&mut data).s()?;
        files.insert(name, parse_model(&data));
    }
    let root = files.get(ROOT).ok_or_else(|| err!("mesh.broken", format = "3MF"))?;
    let mut entries: Vec<Component> = if root.items.is_empty() {
        let mut ids: Vec<&String> = root.objects.keys().collect();
        ids.sort();
        ids.into_iter().map(|id| Component { object: id.clone(), path: None, transform: Affine::ID }).collect()
    } else {
        root.items.clone()
    };
    let lookup = |id: &str, p: &str| find(&files, id, p);

    // アイテムが 1 つでも中身が複数コンポーネントなら、コンポーネント単位で分ける
    if entries.len() == 1 {
        let only = entries[0].clone();
        let p = only.path.clone().unwrap_or(ROOT.into());
        if let Some(o) = lookup(&only.object, &p) {
            if o.triangles.is_empty() && o.components.len() > 1 {
                entries = o
                    .components
                    .iter()
                    .map(|c| Component { object: c.object.clone(), path: Some(c.path.clone().unwrap_or(p.clone())), transform: only.transform.then(&c.transform) })
                    .collect();
            }
        }
    }

    fn emit(files: &HashMap<String, ModelFile>, id: &str, path: &str, tf: &Affine, depth: usize, out: &mut Vec<f32>) {
        if depth > 16 {
            return;
        }
        let Some(o) = find(files, id, path) else { return };
        if !o.triangles.is_empty() {
            let v: Vec<[f32; 3]> = o.vertices.iter().map(|&p| tf.apply(p)).collect();
            for t in &o.triangles {
                if t.iter().all(|&i: &usize| i < v.len()) {
                    for &i in t {
                        out.extend(v[i]);
                    }
                }
            }
        }
        for c in &o.components {
            emit(files, &c.object, c.path.as_deref().unwrap_or(path), &tf.then(&c.transform), depth + 1, out);
        }
    }

    let mut parts = vec![];
    for e in &entries {
        let p = e.path.clone().unwrap_or(ROOT.into());
        let mut tris = vec![];
        emit(&files, &e.object, &p, &e.transform, 0, &mut tris);
        let name = lookup(&e.object, &p).map(|o| o.name.clone()).unwrap_or_default();
        parts.push(Part { name, tris });
    }
    Ok(parts)
}

fn find<'a>(files: &'a HashMap<String, ModelFile>, id: &str, path: &str) -> Option<&'a Object> {
    files.get(path.trim_start_matches('/')).and_then(|f| f.objects.get(id))
}

fn attr(e: &BytesStart, local: &[u8]) -> Option<String> {
    e.attributes().flatten().find(|a| a.key.local_name().as_ref() == local).map(|a| String::from_utf8_lossy(&a.value).into_owned())
}

fn parse_model(data: &[u8]) -> ModelFile {
    let mut reader = quick_xml::Reader::from_reader(data);
    let mut buf = vec![];
    let mut file = ModelFile::default();
    let mut current: Option<String> = None;
    let f = |e: &BytesStart, k: &[u8]| -> f32 { attr(e, k).and_then(|s| s.parse().ok()).unwrap_or(0.0) };
    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) | Ok(Event::Empty(e)) => match e.local_name().as_ref() {
                b"object" => {
                    current = attr(&e, b"id");
                    if let Some(id) = &current {
                        file.objects.insert(id.clone(), Object { name: attr(&e, b"name").unwrap_or_default(), ..Default::default() });
                    }
                }
                b"vertex" => {
                    if let Some(o) = current.as_ref().and_then(|id| file.objects.get_mut(id)) {
                        o.vertices.push([f(&e, b"x"), f(&e, b"y"), f(&e, b"z")]);
                    }
                }
                b"triangle" => {
                    let idx = |k: &[u8]| attr(&e, k).and_then(|s| s.parse::<usize>().ok());
                    if let (Some(a), Some(b), Some(c)) = (idx(b"v1"), idx(b"v2"), idx(b"v3")) {
                        if let Some(o) = current.as_ref().and_then(|id| file.objects.get_mut(id)) {
                            o.triangles.push([a, b, c]);
                        }
                    }
                }
                b"component" => {
                    if let (Some(o), Some(oid)) = (current.as_ref().and_then(|id| file.objects.get_mut(id)), attr(&e, b"objectid")) {
                        o.components.push(Component { object: oid, path: attr(&e, b"path"), transform: Affine::parse(attr(&e, b"transform").as_deref()) });
                    }
                }
                b"item" => {
                    if let Some(oid) = attr(&e, b"objectid") {
                        file.items.push(Component { object: oid, path: attr(&e, b"path"), transform: Affine::parse(attr(&e, b"transform").as_deref()) });
                    }
                }
                _ => {}
            },
            Ok(Event::End(e)) if e.local_name().as_ref() == b"object" => current = None,
            Ok(Event::Eof) | Err(_) => break,
            _ => {}
        }
        buf.clear();
    }
    file
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cube_volume_from_obj() {
        let text = "v 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\nv 0 0 1\nv 1 0 1\nv 1 1 1\nv 0 1 1\n\
                    f 1 3 2\nf 1 4 3\nf 5 6 7\nf 5 7 8\nf 1 2 6\nf 1 6 5\nf 2 3 7\nf 2 7 6\nf 3 4 8\nf 3 8 7\nf 4 1 5\nf 4 5 8\n";
        let s = stats(&[Part { name: String::new(), tris: obj(text) }]);
        assert_eq!(s.triangles, 12);
        assert!((s.volume - 1.0).abs() < 1e-6);
        assert_eq!(s.size, [1.0, 1.0, 1.0]);
    }

    #[test]
    fn affine_compose() {
        let a = Affine::parse(Some("1 0 0 0 1 0 0 0 1 10 0 0"));
        let b = Affine::parse(Some("0 1 0 -1 0 0 0 0 1 0 0 0")); // z 軸 90°
        let v = a.then(&b).apply([1.0, 0.0, 0.0]);
        assert!((v[0] - 10.0).abs() < 1e-5 && (v[1] - 1.0).abs() < 1e-5);
    }

    #[test]
    fn reads_3mf_zip() {
        use std::io::Write;
        let model = r#"<?xml version="1.0"?><model xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><resources>
<object id="1" type="model"><mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex x="0" y="1" z="0"/></vertices>
<triangles><triangle v1="0" v2="1" v3="2"/></triangles></mesh></object></resources><build><item objectid="1"/></build></model>"#;
        let path = std::env::temp_dir().join(format!("fabables-test-{}.3mf", std::process::id()));
        let mut w = zip::ZipWriter::new(fs::File::create(&path).unwrap());
        w.start_file("3D/3dmodel.model", zip::write::SimpleFileOptions::default()).unwrap();
        w.write_all(model.as_bytes()).unwrap();
        w.finish().unwrap();
        let parts = three_mf(&path);
        fs::remove_file(&path).ok();
        let tris: usize = parts.unwrap().iter().map(|p| p.tris.len() / 9).sum();
        assert_eq!(tris, 1);
    }
}
