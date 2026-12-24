fn main() {
  // Mac では Apple Intelligence を呼ぶ補助プログラム（ai-helper/main.swift）を作り、
  // tauri.macos.conf.json の externalBin としてアプリに同梱する。
  if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
    build_ai_helper();
  }
  tauri_build::build()
}

fn build_ai_helper() {
  use std::process::Command;
  println!("cargo:rerun-if-changed=ai-helper/main.swift");
  let target = std::env::var("TARGET").unwrap();
  let arch = target.split('-').next().unwrap();
  std::fs::create_dir_all("binaries").unwrap();
  let out = format!("binaries/fabables-ai-{target}");
  let sdk = Command::new("xcrun").arg("--show-sdk-path").output().expect("xcrun");
  let sdk = String::from_utf8_lossy(&sdk.stdout).trim().to_string();
  let status = Command::new("swiftc")
    .args(["-O", "-swift-version", "5", "-target", &format!("{arch}-apple-macos14.0"), "-sdk", &sdk])
    // macOS 26 より前でも起動できるように（そのときは「使えない」と答える）
    .args(["-Xlinker", "-weak_framework", "-Xlinker", "FoundationModels"])
    .args(["ai-helper/main.swift", "-o", &out])
    .status()
    .expect("swiftc");
  assert!(status.success(), "ai-helper のビルドに失敗しました");
}
