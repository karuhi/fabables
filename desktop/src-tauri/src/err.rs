// 画面に出すエラーは文言ではなくコードで返し、画面側（desktop/src/i18n の errors.*）で訳す。
// 形は `{"code":"sites.notFound","params":{"site":"Printables"}}` の JSON 文字列。
// 開発者向けの内部エラー（不正な引数など）と、OS・ライブラリ由来のエラー（.s()）は文字列のまま返す。

/// `err!("ai.noKey")` / `err!("sites.connect", site = "Printables", detail = e)`
macro_rules! err {
    ($code:literal) => {
        serde_json::json!({ "code": $code, "params": {} }).to_string()
    };
    ($code:literal, $($key:ident = $value:expr),+ $(,)?) => {
        serde_json::json!({ "code": $code, "params": { $(stringify!($key): ($value).to_string()),+ } }).to_string()
    };
}
