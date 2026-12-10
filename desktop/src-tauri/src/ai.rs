// タグの提案と整理。Mac / Windows の両方で動くよう Claude API を使う。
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
}

#[tauri::command]
pub fn ai_status() -> AiStatus {
    let stored = entry().ok().and_then(|e| e.get_password().ok()).is_some_and(|k| !k.is_empty());
    AiStatus { available: api_key().is_some(), from_env: !stored && api_key().is_some() }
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
    let key = api_key().ok_or("Anthropic の API キーが設定されていません（設定画面で入力できます）")?;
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
        .map_err(|e| format!("Claude API に繋がりません（{e}）"))?;
    let status = res.status();
    let v: Value = res.json().await.map_err(|_| "Claude API の応答を読めませんでした")?;
    if !status.is_success() {
        let msg = v["error"]["message"].as_str().unwrap_or("");
        return Err(match status.as_u16() {
            401 => "API キーが正しくありません".into(),
            429 => "Claude API の利用上限に達しました。しばらくしてからお試しください".into(),
            529 | 503 => "Claude API が混み合っています。しばらくしてからお試しください".into(),
            s => format!("Claude API エラー（HTTP {s}）{msg}"),
        });
    }
    match v["stop_reason"].as_str() {
        Some("refusal") => return Err("AI がこの依頼を処理できませんでした".into()),
        Some("max_tokens") => return Err("AI の応答が長すぎて途中で切れました".into()),
        _ => {}
    }
    let text: String = v["content"].as_array().into_iter().flatten().filter(|b| b["type"] == "text").filter_map(|b| b["text"].as_str()).collect();
    serde_json::from_str(&text).map_err(|_| "AI の応答を JSON として読めませんでした".to_string())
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
    let notes: String = input.notes.chars().take(1500).collect();
    let mut lines = vec![format!("モデル名: {}", input.name)];
    if !input.designer.is_empty() {
        lines.push(format!("作者: {}", input.designer));
    }
    if !input.material.is_empty() {
        lines.push(format!("推奨素材: {}", input.material));
    }
    if !input.file_names.is_empty() {
        lines.push(format!("ファイル: {}", input.file_names.iter().take(30).cloned().collect::<Vec<_>>().join(", ")));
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
        format!("既存のタグ一覧: {}", input.vocabulary.iter().take(400).cloned().collect::<Vec<_>>().join(", "))
    });
    let schema = json!({
        "type": "object",
        "properties": { "tags": { "type": "array", "items": { "type": "string" } } },
        "required": ["tags"],
        "additionalProperties": false
    });
    let v = ask(SUGGEST_SYSTEM, lines.join("\n"), schema).await?;
    Ok(strings(&v["tags"]).into_iter().filter(|t| t.chars().count() <= 20).take(6).collect())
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

#[tauri::command]
pub async fn ai_tag_cleanup(tags: Vec<TagCount>) -> R<Cleanup> {
    if tags.len() < 2 {
        return Ok(Cleanup { merges: vec![], vague: vec![] });
    }
    let names: std::collections::HashSet<&str> = tags.iter().map(|t| t.name.as_str()).collect();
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
