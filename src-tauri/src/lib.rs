use std::{
    error::Error,
    fs::{self, OpenOptions},
    io::{self, BufRead, BufReader, ErrorKind, Write},
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::{Arc, Mutex, mpsc},
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder, path::BaseDirectory};

struct ServerProcess(Mutex<Option<Child>>);

fn stop_child(child: &mut Child) {
    if let Err(error) = child.kill() {
        if error.kind() != ErrorKind::InvalidInput {
            eprintln!("Could not stop TeXsmith server process: {error}");
        }
    }
    if let Err(error) = child.wait() {
        eprintln!("Could not wait for TeXsmith server process: {error}");
    }
}

impl ServerProcess {
    fn stop(&self) {
        let mut child = match self.0.lock() {
            Ok(child) => child,
            Err(error) => {
                eprintln!("Recovering TeXsmith server process lock: {error}");
                error.into_inner()
            }
        };
        let Some(mut child) = child.take() else {
            return;
        };

        match child.try_wait() {
            Ok(Some(_)) => return,
            Ok(None) => {}
            Err(error) => {
                eprintln!("Could not inspect TeXsmith server process: {error}");
            }
        }

        let pid = match i32::try_from(child.id()) {
            Ok(pid) => pid,
            Err(error) => {
                eprintln!("TeXsmith server process ID is out of range: {error}");
                stop_child(&mut child);
                return;
            }
        };
        #[cfg(unix)]
        let stopped = unsafe { libc::kill(pid, libc::SIGTERM) } == 0;
        #[cfg(windows)]
        let stopped = {
            use std::os::windows::process::CommandExt;
            Command::new("taskkill")
                .args(["/PID", &pid.to_string(), "/T", "/F"])
                .creation_flags(0x08000000)
                .status()
                .map(|status| status.success())
                .unwrap_or_else(|error| {
                    eprintln!("Could not stop TeXsmith server process tree: {error}");
                    false
                })
        };

        if !stopped {
            if let Err(error) = child.kill() {
                if error.kind() != ErrorKind::InvalidInput {
                    eprintln!("Could not stop TeXsmith server process: {error}");
                }
            }
        }
        if let Err(error) = child.wait() {
            eprintln!("Could not wait for TeXsmith server process: {error}");
        }
    }
}

impl Drop for ServerProcess {
    fn drop(&mut self) {
        self.stop();
    }
}

fn normalize_windows_path(path: PathBuf) -> PathBuf {
    #[cfg(windows)]
    {
        if let Some(raw) = path.to_str() {
            if let Some(rest) = raw.strip_prefix(r"\\?\UNC\") {
                return PathBuf::from(format!(r"\\{rest}"));
            }
            if let Some(rest) = raw.strip_prefix(r"\\?\") {
                return PathBuf::from(rest);
            }
        }
    }
    path
}

fn format_stderr_tail(stderr_lines: &Arc<Mutex<Vec<String>>>) -> String {
    let Ok(lines) = stderr_lines.lock() else {
        return String::new();
    };
    if lines.is_empty() {
        String::new()
    } else {
        format!("\n\nServer output:\n{}", lines.join("\n"))
    }
}

#[cfg(windows)]
fn show_error_dialog(message: &str) {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use std::ptr;

    #[link(name = "user32")]
    unsafe extern "system" {
        fn MessageBoxW(
            hwnd: *mut std::ffi::c_void,
            lp_text: *const u16,
            lp_caption: *const u16,
            u_type: u32,
        ) -> i32;
    }

    const MB_OK: u32 = 0x0000_0000;
    const MB_ICONERROR: u32 = 0x0000_0010;

    let title: Vec<u16> = OsStr::new("TeXsmith failed to start")
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let body: Vec<u16> = OsStr::new(message)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    unsafe {
        MessageBoxW(
            ptr::null_mut(),
            body.as_ptr(),
            title.as_ptr(),
            MB_OK | MB_ICONERROR,
        );
    }
}

pub fn report_startup_error(message: &str) {
    eprintln!("TeXsmith failed to start: {message}");
    let log_path = std::env::temp_dir().join("texsmith-startup.log");
    let timestamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or(0);
    if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(&log_path) {
        let _ = writeln!(file, "[{timestamp}] {message}");
    }
    #[cfg(windows)]
    {
        let full_message = format!("{message}\n\nLog: {}", log_path.display());
        show_error_dialog(&full_message);
    }
}

fn application_root(app: &AppHandle) -> Result<PathBuf, Box<dyn Error>> {
    if cfg!(debug_assertions) {
        return Ok(normalize_windows_path(
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../"),
        ));
    }
    Ok(normalize_windows_path(
        app.path().resource_dir()?.join("app"),
    ))
}

fn projects_root(app: &AppHandle) -> Result<PathBuf, Box<dyn Error>> {
    if cfg!(debug_assertions) {
        return Ok(normalize_windows_path(
            application_root(app)?.join("projects"),
        ));
    }
    Ok(normalize_windows_path(
        app.path().document_dir()?.join("TeXsmith").join("projects"),
    ))
}

fn launch_server(
    app: &AppHandle,
    root: &PathBuf,
    projects: &PathBuf,
) -> Result<(Child, String), Box<dyn Error>> {
    fs::create_dir_all(projects)?;
    let server_path = normalize_windows_path(root.join("ui-server.mjs"));
    let mut command = if cfg!(debug_assertions) {
        let mut command = Command::new("node");
        command.arg(&server_path);
        command
    } else {
        let runtime = normalize_windows_path(
            app.path()
                .resolve("binaries/node-runtime.exe", BaseDirectory::Resource)?,
        );
        let mut command = Command::new(runtime);
        command.arg(&server_path);
        command
    };

    command
        .current_dir(root)
        .env("PORT", "0")
        .env("TEXSMITH_PROJECTS_DIR", projects)
        .env("TEXSMITH_PROJECT_DIR", projects.join("main"))
        .env("TEXSMITH_DESKTOP", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }

    let mut child = command.spawn()?;
    let Some(stdout) = child.stdout.take() else {
        stop_child(&mut child);
        return Err(io::Error::other("TeXsmith server stdout was not captured").into());
    };
    let Some(stderr) = child.stderr.take() else {
        stop_child(&mut child);
        return Err(io::Error::other("TeXsmith server stderr was not captured").into());
    };
    let (sender, receiver) = mpsc::channel();

    thread::spawn(move || {
        for line in BufReader::new(stdout).lines() {
            match line {
                Ok(line) => {
                    if sender.send(Ok(line)).is_err() {
                        return;
                    }
                }
                Err(error) => {
                    let _ = sender.send(Err(error));
                    return;
                }
            }
        }
    });
    let stderr_lines = Arc::new(Mutex::new(Vec::<String>::new()));
    let stderr_buffer = Arc::clone(&stderr_lines);
    thread::spawn(move || {
        for line in BufReader::new(stderr).lines() {
            match line {
                Ok(line) => {
                    eprintln!("TeXsmith server: {line}");
                    if let Ok(mut lines) = stderr_buffer.lock() {
                        if lines.len() >= 20 {
                            lines.remove(0);
                        }
                        lines.push(line);
                    }
                }
                Err(error) => {
                    eprintln!("Could not read TeXsmith server output: {error}");
                    return;
                }
            }
        }
    });

    let deadline = Instant::now() + Duration::from_secs(15);
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                let tail = format_stderr_tail(&stderr_lines);
                return Err(io::Error::other(format!(
                    "TeXsmith server exited before becoming ready ({status}){tail}"
                ))
                .into());
            }
            Ok(None) => {}
            Err(error) => {
                stop_child(&mut child);
                return Err(error.into());
            }
        }
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            stop_child(&mut child);
            let tail = format_stderr_tail(&stderr_lines);
            return Err(io::Error::new(
                ErrorKind::TimedOut,
                format!("TeXsmith server did not become ready within 15 seconds{tail}"),
            )
            .into());
        }
        match receiver.recv_timeout(remaining.min(Duration::from_millis(250))) {
            Ok(Ok(line)) => {
                if let Some(url) = line.strip_prefix("TeXsmith UI: ") {
                    if url.starts_with("http://127.0.0.1:") {
                        return Ok((child, url.to_owned()));
                    }
                    stop_child(&mut child);
                    return Err(io::Error::new(
                        ErrorKind::InvalidData,
                        "TeXsmith server reported a non-loopback address",
                    )
                    .into());
                }
                eprintln!("TeXsmith server: {line}");
            }
            Ok(Err(error)) => {
                stop_child(&mut child);
                return Err(error.into());
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {}
            Err(mpsc::RecvTimeoutError::Disconnected) => {
                stop_child(&mut child);
                let tail = format_stderr_tail(&stderr_lines);
                return Err(io::Error::other(format!(
                    "TeXsmith server stopped before becoming ready{tail}"
                ))
                .into());
            }
        }
    }
}

pub fn run() -> tauri::Result<()> {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(ServerProcess(Mutex::new(None)))
        .setup(|app| {
            let url = if cfg!(debug_assertions) {
                "http://127.0.0.1:4173".to_owned()
            } else {
                let root = application_root(app.handle())?;
                let projects = projects_root(app.handle())?;
                let (mut child, url) = launch_server(app.handle(), &root, &projects)?;
                let state = app.state::<ServerProcess>();
                let mut process = match state.0.lock() {
                    Ok(process) => process,
                    Err(error) => {
                        stop_child(&mut child);
                        return Err(io::Error::other(error.to_string()).into());
                    }
                };
                *process = Some(child);
                url
            };

            let window_builder =
                WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url.parse()?))
                    .title("TeXsmith")
                    .inner_size(1440.0, 900.0)
                    .min_inner_size(900.0, 600.0)
                    .resizable(true)
                    .decorations(false);
            #[cfg(windows)]
            let window_builder = window_builder.shadow(true);
            window_builder.build()?;
            Ok(())
        })
        .build(tauri::generate_context!())?;

    app.run(|handle, event| {
        if let tauri::RunEvent::Exit = event {
            if let Some(server) = handle.try_state::<ServerProcess>() {
                server.stop();
            }
        }
    });
    Ok(())
}
