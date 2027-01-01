// タグの提案と整理。Mac で Apple Intelligence が使えるならそれ（オンデバイス、キー不要）、
// 使えなければ Claude API を使う（Windows は常に Claude API）。
// キーは OS のキーチェーン（macOS Keychain / Windows 資格情報マネージャー）に保存し、DB やファイルには書かない。
use crate::db::{OrStr, R};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

const SERVICE: &str = "dev.karuhi.fabables";
const ACCOUNT: &str = "anthropic-api-key";
const MODEL: &str = "claude-opus-5-5";

fn entry() -> R<keyring::Entry> {
    keyring::Entry::new(SERVICE, ACCOUNT).s()
}

fn api_key() -> Option<String> {
    entry().ok().and_then(|e| e.get_password().ok()).filter(|k| !k.is_empty()).or_else(|| std::env::var("ANTHROPIC_API_KEY").ok().filter(|k| !k.is_empty()))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiStatus {
    available: bool,
    from_env: bool,
    /// 資格情報ストアにキーがあるか（Apple Intelligence を使っていても、設定画面から消せるようにする）。
    key_stored: bool,
    /// 実際に使うもの。"apple" / "claude"、どちらも使えなければ None。
    provider: Option<&'static str>,
    /// Mac で Apple Intelligence が使えない理由（notEnabled など）。Mac 以外では None。
    apple_reason: Option<String>,
}

#[tauri::command]
pub async fn ai_status() -> AiStatus {
    let stored = entry().ok().and_then(|e| e.get_password().ok()).is_some_and(|k| !k.is_empty());
    let has_key = api_key().is_some();
    let apple = apple::status().await;
    let provider = match (&apple, has_key) {
        (Some(Ok(())), _) => Some("apple"),
        (_, true) => Some("claude"),
        _ => None,
    };
    AiStatus { available: provider.is_some(), from_env: !stored && has_key, key_stored: stored, provider, apple_reason: apple.and_then(|r| r.err()) }
}

/// Mac に同梱した補助プログラム（ai-helper/main.swift）経由で Apple Intelligence を呼ぶ。
mod apple {
    use crate::db::R;
    use serde_json::Value;

    /// Mac 以外では None。Mac では使えれば Ok、使えなければその理由。
    pub async fn status() -> Option<Result<(), String>> {
        if !cfg!(target_os = "macos") {
            return None;
        }
        Some(match call("status", Value::Null, |_| {}).await {
            Ok(v) if v["available"] == true => Ok(()),
            Ok(v) => Err(v["reason"].as_str().unwrap_or("other").to_string()),
            Err(_) => Err("other".into()),
        })
    }

    pub async fn available() -> bool {
        matches!(status().await, Some(Ok(())))
    }

    /// on_progress は補助プログラムが標準エラーに出す進み具合（1 行 1 JSON）を受け取る。
    pub async fn call(command: &'static str, input: Value, on_progress: impl Fn(Value) + Send + 'static) -> R<Value> {
        tokio::task::spawn_blocking(move || call_blocking(command, &input, on_progress)).await.map_err(|e| e.to_string())?
    }

    fn call_blocking(command: &str, input: &Value, on_progress: impl Fn(Value)) -> R<Value> {
        use std::io::{BufRead, Read, Write};
        use std::process::{Command, Stdio};
        // tauri が externalBin を本体の実行ファイルと同じフォルダに置く（開発時も .app でも）
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let helper = exe.with_file_name("fabables-ai");
        let mut child = Command::new(helper)
            .arg(command)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| err!("ai.appleFailed", detail = e))?;
        // status のように入力を読まずに終わることもあるので、書き込みの失敗は無視して出力で判断する
        let _ = child.stdin.take().unwrap().write_all(input.to_string().as_bytes());
        // 結果（標準出力）は別スレッドで読み、こちらでは進み具合（標準エラー）を読む
        let mut stdout = child.stdout.take().unwrap();
        let reader = std::thread::spawn(move || {
            let mut buf = Vec::new();
            let _ = stdout.read_to_end(&mut buf);
            buf
        });
        for line in std::io::BufReader::new(child.stderr.take().unwrap()).lines().map_while(Result::ok) {
            if let Ok(p) = serde_json::from_str::<Value>(&line) {
                on_progress(p);
            }
        }
        let _ = child.wait();
        let out = reader.join().map_err(|_| "ai-helper".to_string())?;
        let v: Value = serde_json::from_slice(&out).map_err(|_| err!("ai.badJson"))?;
        if let Some(e) = v.get("error") {
            let detail = e["detail"].as_str().unwrap_or("");
            return Err(match e["code"].as_str().unwrap_or("") {
                "guardrail" => err!("ai.appleGuardrail"),
                "contextTooLong" => err!("ai.appleTooLong"),
                "unsupportedLanguage" => err!("ai.appleLanguage"),
                "unavailable" => err!("ai.appleUnavailable"),
                _ => err!("ai.appleFailed", detail = detail),
            });
        }
        Ok(v)
    }
}

/// 空文字なら削除。
#[tauri::command]
pub fn ai_set_key(key: String) -> R<()> {
    let e = entry()?;
    if key.trim().is_empty() {
        let _ = e.delete_credential();
        return Ok(());
    }
    e.set_password(key.trim()).s()
}

/// 構造化出力（JSON Schema）で 1 回呼んで、結果の JSON を返す。
async fn ask(system: &str, user: String, schema: Value) -> R<Value> {
    let key = api_key().ok_or_else(|| err!("ai.noKey"))?;
    let body = json!({
        "model": MODEL,
        "max_tokens": 16000,
        // 分類程度の作業なので浅く考えさせて速く返す
        "output_config": { "effort": "low", "format": { "type": "json_schema", "schema": schema } },
        // 安全側の判定で断られたときは API 側で別モデルに回してもらう
        "fallbacks": "default",
        "system": system,
        "messages": [{ "role": "user", "content": user }],
    });
    let res = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(180))
        .build()
        .s()?
        .post("https://api.anthropic.com/v1/messages")
        .header("x-api-key", key)
        .header("anthropic-version", "2026-10-21")
        .header("anthropic-beta", "server-side-fallback-2026-07-01")
        .json(&body)
        .send()
        .await
        .map_err(|e| err!("ai.connect", detail = e))?;
    let status = res.status();
    let v: Value = res.json().await.map_err(|_| err!("ai.badResponse"))?;
    if !status.is_success() {
        let msg = v["error"]["message"].as_str().unwrap_or("");
        return Err(match status.as_u16() {
            401 => err!("ai.invalidKey"),
            429 => err!("ai.rateLimited"),
            529 | 503 => err!("ai.overloaded"),
            s => err!("ai.http", status = s, detail = msg),
        });
    }
    match v["stop_reason"].as_str() {
        Some("refusal") => return Err(err!("ai.refusal")),
        Some("max_tokens") => return Err(err!("ai.truncated")),
        _ => {}
    }
    let text: String = v["content"].as_array().into_iter().flatten().filter(|b| b["type"] == "text").filter_map(|b| b["text"].as_str()).collect();
    serde_json::from_str(&text).map_err(|_| err!("ai.badJson"))
}

fn strings(v: &Value) -> Vec<String> {
    v.as_array().into_iter().flatten().filter_map(|x| x.as_str()).map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect()
}

// ---------- タグ提案 ----------

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TagInput {
    name: String,
    designer: String,
    notes: String,
    material: String,
    file_names: Vec<String>,
    existing_tags: Vec<String>,
    vocabulary: Vec<String>,
}

const SUGGEST_SYSTEM: &str = "あなたは3Dプリント用モデルのライブラリを整理するアシスタントです。\
モデルの情報から、検索や分類に役立つタグを3〜6個提案してください。\n\
ルール:\n\
- 既存のタグ一覧に意味が合うものがあれば、新しい言葉を作らずその表記をそのまま使う。\n\
- タグは短い日本語の名詞（例: 収納, 工具, ケーブル整理, キッチン, おもちゃ, Raspberry Pi）。固有の製品名・規格は英数字のままでよい。\n\
- 用途・設置場所・対象機器・形状などの観点で選ぶ。\n\
- 作者名、ファイル拡張子、「3Dプリント」「モデル」のような全モデルに当てはまる語は使わない。\n\
- すでに付いているタグは提案に含めない。";

/// 3〜6 個のタグ候補。既存語彙との突き合わせ（表記の寄せ）は画面側で行う。
#[tauri::command]
pub async fn ai_suggest_tags(input: TagInput) -> R<Vec<String>> {
    let tags = if apple::available().await {
        // オンデバイスのモデルは文脈が短い（約 4000 トークン）ので、渡す量を減らす
        let prompt = suggest_prompt(&input, 600, 20, 200);
        let v = apple::call("suggest", json!({ "instructions": SUGGEST_SYSTEM, "prompt": prompt }), |_| {}).await?;
        strings(&v["tags"])
    } else {
        let schema = json!({
            "type": "object",
            "properties": { "tags": { "type": "array", "items": { "type": "string" } } },
            "required": ["tags"],
            "additionalProperties": false
        });
        let v = ask(SUGGEST_SYSTEM, suggest_prompt(&input, 1500, 30, 400), schema).await?;
        strings(&v["tags"])
    };
    Ok(clean_suggestions(tags, &input.existing_tags))
}

/// 指示しても混ざることがある、すでに付いているタグ・重複・全モデルに当てはまる語を除く。
fn clean_suggestions(tags: Vec<String>, existing: &[String]) -> Vec<String> {
    const GENERIC: [&str; 5] = ["3Dプリント", "3Dプリンター", "3Dモデル", "モデル", "模型"];
    let mut seen: std::collections::HashSet<String> = existing.iter().cloned().collect();
    tags.into_iter().filter(|t| t.chars().count() <= 20 && !GENERIC.contains(&t.as_str()) && seen.insert(t.clone())).take(6).collect()
}

fn suggest_prompt(input: &TagInput, notes_max: usize, files_max: usize, vocab_max: usize) -> String {
    let notes: String = input.notes.chars().take(notes_max).collect();
    let mut lines = vec![format!("モデル名: {}", input.name)];
    if !input.designer.is_empty() {
        lines.push(format!("作者: {}", input.designer));
    }
    if !input.material.is_empty() {
        lines.push(format!("推奨素材: {}", input.material));
    }
    if !input.file_names.is_empty() {
        lines.push(format!("ファイル: {}", input.file_names.iter().take(files_max).cloned().collect::<Vec<_>>().join(", ")));
    }
    if !notes.is_empty() {
        lines.push(format!("メモ:\n{notes}"));
    }
    if !input.existing_tags.is_empty() {
        lines.push(format!("すでに付いているタグ: {}", input.existing_tags.join(", ")));
    }
    lines.push(if input.vocabulary.is_empty() {
        "既存のタグ一覧: （まだありません）".into()
    } else {
        format!("既存のタグ一覧: {}", input.vocabulary.iter().take(vocab_max).cloned().collect::<Vec<_>>().join(", "))
    });
    lines.join("\n")
}

// ---------- タグ整理 ----------

#[derive(Deserialize)]
pub struct TagCount {
    name: String,
    count: usize,
}

#[derive(Serialize)]
pub struct MergeGroup {
    tags: Vec<String>,
    into: String,
}

#[derive(Serialize)]
pub struct Cleanup {
    merges: Vec<MergeGroup>,
    vague: Vec<String>,
}

const CLEANUP_SYSTEM: &str = "3Dプリント用モデルライブラリのタグを整理します。タグ一覧（括弧内は使っているモデル数）を見て、次の2つを答えてください。\n\
1. merges: 同じものを指していて1つにまとめられるタグの組と、まとめ先の表記（組の中で最も使われているもの、同数なら日本語の表記）。\n\
   対象: 同義語・言い換え（keychain と keyring）、英語と日本語（toy と おもちゃ）、カタカナ表記（tool と ツール）、綴り間違い（lamp と lampo）。\n\
   対象外: 一方が他方の一種・部品・付属品・関連品なだけのもの（gear と gearbox、card と cardholder、tool と knife、airtag と keyring）。\n\
2. vague: 物の種類や用途を表さず、それだけでは分類の役に立たない形容詞的な語（cool, small, nice など）。名詞としても使う語（stand など）は含めない。\n\
ほとんどのタグはどちらにも入らないのが普通です。自信がないものは出さないでください。表記は一覧のとおりに書いてください。";

/// on_progress: Apple Intelligence のときだけ、{"phase", "done", "total"} を順に送る（Claude は 1 回で返るので送らない）。
#[tauri::command]
pub async fn ai_tag_cleanup(tags: Vec<TagCount>, on_progress: tauri::ipc::Channel<Value>) -> R<Cleanup> {
    if tags.len() < 2 {
        return Ok(Cleanup { merges: vec![], vague: vec![] });
    }
    let names: std::collections::HashSet<&str> = tags.iter().map(|t| t.name.as_str()).collect();
    if apple::available().await {
        let v = apple::call("cleanup", json!({ "tags": tags.iter().map(|t| json!({ "name": t.name, "count": t.count })).collect::<Vec<_>>() }), move |p| {
            let _ = on_progress.send(p);
        })
        .await?;
        let pairs: Vec<(String, String)> = v["pairs"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|p| Some((p[0].as_str()?.to_string(), p[1].as_str()?.to_string())))
            .filter(|(a, b)| names.contains(a.as_str()) && names.contains(b.as_str()))
            .collect();
        let vague = strings(&v["vague"]).into_iter().filter(|t| names.contains(t.as_str())).collect();
        return Ok(Cleanup { merges: group_pairs(&tags, &pairs), vague });
    }
    let list = tags.iter().map(|t| format!("{} ({})", t.name, t.count)).collect::<Vec<_>>().join(", ");
    let schema = json!({
        "type": "object",
        "properties": {
            "merges": { "type": "array", "items": {
                "type": "object",
                "properties": { "tags": { "type": "array", "items": { "type": "string" } }, "into": { "type": "string" } },
                "required": ["tags", "into"],
                "additionalProperties": false
            } },
            "vague": { "type": "array", "items": { "type": "string" } }
        },
        "required": ["merges", "vague"],
        "additionalProperties": false
    });
    let v = ask(CLEANUP_SYSTEM, format!("タグ一覧: {list}"), schema).await?;
    // 一覧に無い表記（AI の書き換え）は捨てる
    let merges = v["merges"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|g| {
            let into = g["into"].as_str()?.trim().to_string();
            let mut tags: Vec<String> = strings(&g["tags"]).into_iter().filter(|t| names.contains(t.as_str())).collect();
            if !tags.contains(&into) {
                tags.push(into.clone());
            }
            tags.dedup();
            (names.contains(into.as_str()) && tags.len() >= 2).then_some(MergeGroup { tags, into })
        })
        .collect();
    let vague = strings(&v["vague"]).into_iter().filter(|t| names.contains(t.as_str())).collect();
    Ok(Cleanup { merges, vague })
}

/// 「同じ」と判定された組をつないでグループにする。まとめ先は使っているモデルが多い方、同数なら短い方。
fn group_pairs(tags: &[TagCount], pairs: &[(String, String)]) -> Vec<MergeGroup> {
    use std::collections::HashMap;
    let mut parent: HashMap<&str, &str> = HashMap::new();
    fn root<'a>(parent: &HashMap<&'a str, &'a str>, mut x: &'a str) -> &'a str {
        while let Some(&p) = parent.get(x) {
            if p == x {
                break;
            }
            x = p;
        }
        x
    }
    for (a, b) in pairs {
        let (ra, rb) = (root(&parent, a), root(&parent, b));
        if ra != rb {
            parent.insert(rb, ra);
        }
        parent.entry(ra).or_insert(ra);
    }
    let count: HashMap<&str, usize> = tags.iter().map(|t| (t.name.as_str(), t.count)).collect();
    let mut groups: HashMap<&str, Vec<String>> = HashMap::new();
    for t in tags {
        if parent.contains_key(t.name.as_str()) {
            groups.entry(root(&parent, &t.name)).or_default().push(t.name.clone());
        }
    }
    let mut out: Vec<MergeGroup> = groups
        .into_values()
        .filter(|g| g.len() >= 2)
        .map(|g| {
            let into = g.iter().max_by(|a, b| count[a.as_str()].cmp(&count[b.as_str()]).then(b.chars().count().cmp(&a.chars().count()))).unwrap().clone();
            MergeGroup { tags: g, into }
        })
        .collect();
    out.sort_by(|a, b| a.into.cmp(&b.into));
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tc(name: &str, count: usize) -> TagCount {
        TagCount { name: name.into(), count }
    }

    #[test]
    fn drops_duplicate_existing_and_generic_suggestions() {
        let tags = ["模型", "装飾", "3Dプリント", "装飾", "収納", "おもちゃ"].map(String::from).to_vec();
        assert_eq!(clean_suggestions(tags, &["収納".to_string()]), ["装飾", "おもちゃ"]);
    }

    #[test]
    fn groups_chained_pairs_into_most_used() {
        let tags = vec![tc("toy", 5), tc("おもちゃ", 2), tc("toys", 1), tc("keyring", 1), tc("keychain", 3), tc("gear", 4)];
        let pairs = vec![("おもちゃ".to_string(), "toys".to_string()), ("toy".to_string(), "おもちゃ".to_string()), ("keyring".to_string(), "keychain".to_string())];
        let g = group_pairs(&tags, &pairs);
        assert_eq!(g.len(), 2);
        assert_eq!(g[0].into, "keychain");
        assert_eq!(g[1].into, "toy");
        assert_eq!(g[1].tags.len(), 3);
    }
}
