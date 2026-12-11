// Printables（公開 GraphQL）と MakerWorld（公開 API）からモデル情報を取る。
use crate::db::{OrStr, R};
use regex::Regex;
use serde::Serialize;
use serde_json::{json, Value};
use std::sync::OnceLock;

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct PageInfo {
    pub site: String,
    pub id: String,
    pub name: String,
    pub designer: String,
    pub summary: String,
    pub category: String,
    pub tags: Vec<String>,
    pub nozzle: String,
    pub layer_height: String,
    pub material: String,
    /// 縮小版と原寸。縮小版が落ちたら原寸を使う。
    pub image_urls: Vec<String>,
}

/// ブラウザを装わず、何者かと連絡先（リポジトリ）を名乗る。ブラウザ風の UA は Cloudflare に弾かれる。
const USER_AGENT: &str = "Fabables/1.0 (+https://github.com/karuhi/fabables)";

fn client() -> R<reqwest::Client> {
    reqwest::Client::builder().user_agent(USER_AGENT).timeout(std::time::Duration::from_secs(20)).build().s()
}

fn re(cell: &'static OnceLock<Regex>, pat: &str) -> &'static Regex {
    cell.get_or_init(|| Regex::new(pat).unwrap())
}

/// URL がどのサイトのどのモデルか。対応外なら None。
pub fn identify(url: &str) -> Option<(&'static str, String)> {
    static P: OnceLock<Regex> = OnceLock::new();
    static M: OnceLock<Regex> = OnceLock::new();
    let s = url.trim().to_lowercase();
    if let Some(c) = re(&P, r"printables\.com/(?:[a-z]{2}(?:-[a-z]{2})?/)?model/(\d+)").captures(&s) {
        return Some(("printables", c[1].to_string()));
    }
    if let Some(c) = re(&M, r"makerworld\.com/(?:[a-z]{2}(?:-[a-z]{2})?/)?models/(\d+)").captures(&s) {
        return Some(("makerworld", c[1].to_string()));
    }
    None
}

pub async fn fetch(url: &str) -> R<PageInfo> {
    match identify(url) {
        Some(("printables", id)) => printables(&id).await,
        Some((_, id)) => makerworld(&id).await,
        None => Err(err!("sites.unsupportedUrl")),
    }
}

fn s(v: &Value) -> String {
    v.as_str().unwrap_or("").trim().to_string()
}

fn unique(items: impl IntoIterator<Item = String>) -> Vec<String> {
    let mut seen = std::collections::HashSet::new();
    items.into_iter().filter(|x| !x.is_empty() && seen.insert(x.to_lowercase())).collect()
}

/// [0.4] → "0.4mm"、[0.15, 0.28] → "0.15 / 0.28mm"
pub fn millimeters(values: &[f64]) -> String {
    let nums = unique(values.iter().map(|v| {
        let s = format!("{v:.2}");
        s.trim_end_matches('0').trim_end_matches('.').to_string()
    }));
    if nums.is_empty() { String::new() } else { format!("{}mm", nums.join(" / ")) }
}

async fn printables(id: &str) -> R<PageInfo> {
    let query = "query Print($id: ID!) { print(id: $id) { id name summary user { publicUsername handle } image { filePath } tags { name } category { name } nozzleDiameters layerHeights materials { name } } }";
    let res = client()?
        .post("https://api.printables.com/graphql/")
        .json(&json!({ "query": query, "variables": { "id": id } }))
        .send()
        .await
        .map_err(|e| err!("sites.connect", site = "Printables", detail = e))?;
    if !res.status().is_success() {
        return Err(err!("sites.badResponse", site = "Printables", detail = format!("HTTP {}", res.status().as_u16())));
    }
    let body: Value = res.json().await.map_err(|_| err!("sites.badResponse", site = "Printables", detail = "JSON"))?;
    let p = &body["data"]["print"];
    if p.is_null() {
        if let Some(m) = body["errors"][0]["message"].as_str() {
            return Err(err!("sites.badResponse", site = "Printables", detail = m));
        }
        return Err(err!("sites.notFound", site = "Printables"));
    }
    let mut image_urls = vec![];
    let path = s(&p["image"]["filePath"]);
    if !path.is_empty() {
        let base = "https://media.printables.com/";
        let (dir, file) = path.rsplit_once('/').unwrap_or(("", &path));
        let stem = file.rsplit_once('.').map(|(a, _)| a).unwrap_or(file);
        // web 版と同じ縮小版のパス規則: <dir>/thumbs/inside/1280x960/jpg/<stem>.jpg
        image_urls.push(format!("{base}{dir}/thumbs/inside/1280x960/jpg/{stem}.jpg"));
        image_urls.push(format!("{base}{path}"));
    }
    let nums = |v: &Value| -> Vec<f64> {
        v.as_array().map(|a| a.iter().filter_map(|x| x.as_str().and_then(|s| s.parse().ok()).or(x.as_f64())).collect()).unwrap_or_default()
    };
    let names = |v: &Value| -> Vec<String> { v.as_array().map(|a| a.iter().map(|x| s(&x["name"])).collect()).unwrap_or_default() };
    Ok(PageInfo {
        site: "printables".into(),
        id: s(&p["id"]),
        name: s(&p["name"]),
        designer: [s(&p["user"]["publicUsername"]), s(&p["user"]["handle"])].into_iter().find(|x| !x.is_empty()).unwrap_or_default(),
        summary: s(&p["summary"]).replace("\r\n", "\n"),
        category: s(&p["category"]["name"]),
        tags: names(&p["tags"]).into_iter().filter(|x| !x.is_empty()).collect(),
        nozzle: millimeters(&nums(&p["nozzleDiameters"])),
        layer_height: millimeters(&nums(&p["layerHeights"])),
        material: unique(names(&p["materials"])).join(", "),
        image_urls,
    })
}

async fn makerworld(id: &str) -> R<PageInfo> {
    let res = client()?
        .get(format!("https://makerworld.com/api/v1/design-service/design/{id}"))
        .send()
        .await
        .map_err(|e| err!("sites.connect", site = "MakerWorld", detail = e))?;
    let not_found = || err!("sites.notFound", site = "MakerWorld");
    if res.status().as_u16() == 404 {
        return Err(not_found());
    }
    if !res.status().is_success() {
        return Err(err!("sites.badResponse", site = "MakerWorld", detail = format!("HTTP {}", res.status().as_u16())));
    }
    let d: Value = res.json().await.map_err(|_| err!("sites.badResponse", site = "MakerWorld", detail = "JSON"))?;
    if d["id"].is_null() {
        return Err(not_found());
    }
    // プロファイル（instance）ごとに設定が違うので、既定のものを優先し、なければ全体から拾う
    let instances = d["instances"].as_array().cloned().unwrap_or_default();
    let primary: Vec<Value> = match instances.iter().find(|i| !d["defaultInstanceId"].is_null() && i["id"] == d["defaultInstanceId"]) {
        Some(i) => vec![i.clone()],
        None => instances,
    };
    let nozzles: Vec<f64> = primary.iter().filter_map(|i| i["extention"]["modelInfo"]["compatibility"]["nozzleDiameter"].as_f64()).collect();
    let materials = primary
        .iter()
        .flat_map(|i| i["instanceFilaments"].as_array().cloned().unwrap_or_default())
        .map(|f| s(&f["type"]));
    let cover = s(&d["coverUrl"]);
    Ok(PageInfo {
        site: "makerworld".into(),
        id: d["id"].to_string(),
        name: s(&d["title"]),
        designer: [s(&d["designCreator"]["name"]), s(&d["designCreator"]["handle"])].into_iter().find(|x| !x.is_empty()).unwrap_or_default(),
        summary: plain_text(d["summary"].as_str().unwrap_or("")),
        category: s(&d["categories"][0]["name"]),
        tags: d["tags"].as_array().map(|a| a.iter().map(s).filter(|x| !x.is_empty()).collect()).unwrap_or_default(),
        nozzle: millimeters(&nozzles),
        // MakerWorld は積層ピッチを構造化して持っていない
        layer_height: String::new(),
        material: unique(materials).join(", "),
        image_urls: if cover.is_empty() { vec![] } else { vec![cover] },
    })
}

/// 概要は HTML で来るので、段落・改行だけ残してタグを落とす。
pub fn plain_text(html: &str) -> String {
    static BR: OnceLock<Regex> = OnceLock::new();
    static BLOCK: OnceLock<Regex> = OnceLock::new();
    static LI: OnceLock<Regex> = OnceLock::new();
    static TAG: OnceLock<Regex> = OnceLock::new();
    let mut s = html.replace("\r\n", "\n");
    s = re(&BR, r"(?i)<br\s*/?>").replace_all(&s, "\n").into_owned();
    s = re(&BLOCK, r"(?i)</(?:p|h[1-6]|div|li|ul|ol|blockquote)>").replace_all(&s, "\n").into_owned();
    s = re(&LI, r"(?i)<li[^>]*>").replace_all(&s, "・").into_owned();
    s = re(&TAG, r"<[^>]+>").replace_all(&s, "").into_owned();
    for (k, v) in [("&nbsp;", " "), ("&lt;", "<"), ("&gt;", ">"), ("&quot;", "\""), ("&#39;", "'"), ("&apos;", "'"), ("&amp;", "&")] {
        s = s.replace(k, v);
    }
    let mut out: Vec<&str> = vec![];
    for line in s.lines().map(str::trim) {
        if line.is_empty() && out.last().map_or(true, |l| l.is_empty()) {
            continue;
        }
        out.push(line);
    }
    out.join("\n").trim().to_string()
}

/// 候補 URL を順に試して画像を一時フォルダへ落とす。
pub async fn download_image(urls: &[String]) -> R<std::path::PathBuf> {
    let c = client()?;
    let mut last = err!("image.noUrl");
    for url in urls {
        match c.get(url).send().await {
            Ok(res) if res.status().is_success() => {
                let bytes = res.bytes().await.s()?;
                let name = url.rsplit('/').next().and_then(|n| n.split('?').next()).filter(|n| !n.is_empty()).unwrap_or("image.jpg");
                let dir = std::env::temp_dir().join(format!("fabables-img-{}", crate::db::now_ms()));
                std::fs::create_dir_all(&dir).s()?;
                let dest = dir.join(name);
                std::fs::write(&dest, bytes).s()?;
                return Ok(dest);
            }
            Ok(res) => last = err!("image.download", detail = format!("HTTP {}", res.status().as_u16())),
            Err(e) => last = err!("image.download", detail = e),
        }
    }
    Err(last)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_and_format() {
        assert_eq!(identify("https://www.printables.com/de/model/12345-foo"), Some(("printables", "12345".into())));
        assert_eq!(identify("https://makerworld.com/en/models/987-x#profileId-1"), Some(("makerworld", "987".into())));
        assert_eq!(millimeters(&[0.15, 0.28, 0.15]), "0.15 / 0.28mm");
        assert_eq!(millimeters(&[0.4]), "0.4mm");
        assert_eq!(plain_text("<p>a&amp;b</p><p></p><ul><li>x</li></ul>"), "a&b\n\n・x");
    }

    /// 実際に各サイトへ 1 件ずつ取りに行く。UA や API の変更を確かめるときに手で動かす:
    /// cargo test --lib sites::tests::live_fetch -- --ignored
    #[tokio::test]
    #[ignore]
    async fn live_fetch() {
        let p = fetch("https://www.printables.com/model/3161-3d-benchy").await.unwrap();
        assert_eq!(p.id, "3161");
        assert!(!p.name.is_empty() && !p.image_urls.is_empty());
        let m = fetch("https://makerworld.com/en/models/19535").await.unwrap();
        assert_eq!(m.id, "19535");
        assert!(!m.name.is_empty() && !m.image_urls.is_empty());
    }
}
