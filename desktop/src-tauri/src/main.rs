// Windows のリリース版で余計なコンソールを出さない
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    fabables_lib::run();
}
