// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    if let Err(error) = texsmith_lib::run() {
        texsmith_lib::report_startup_error(&error.to_string());
        std::process::exit(1);
    }
}
