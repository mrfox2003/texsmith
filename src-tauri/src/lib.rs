use std::{
    error::Error,
    fs,
    io::{self, BufRead, BufReader, ErrorKind},
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::{Mutex, mpsc},
    thread,
    time::{Duration, Instant},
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
        let stopped = Command::new("taskkill")
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .status()
            .map(|status| status.success())
            .unwrap_or_else(|error| {
                eprintln!("Could not stop TeXsmith server process tree: {error}");
                false
            });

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

fn application_root(app: &AppHandle) -> Result<PathBuf, Box<dyn Error>> {
    if cfg!(debug_assertions) {
        return Ok(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../"));
    }
    Ok(app.path().resource_dir()?.join("app"))
}

fn projects_root(app: &AppHandle) -> Result<PathBuf, Box<dyn Error>> {
    if cfg!(debug_assertions) {
        return Ok(application_root(app)?.join("projects"));
    }
    Ok(app.path().document_dir()?.join("TeXsmith").join("projects"))
}

fn launch_server(
    app: &AppHandle,
    root: &PathBuf,
    projects: &PathBuf,
) -> Result<(Child, String), Box<dyn Error>> {
    fs::create_dir_all(projects)?;
    let server_path = root.join("ui-server.mjs");
    let mut command = if cfg!(debug_assertions) {
        let mut command = Command::new("node");
        command.arg(&server_path);
        command
    } else {
        let runtime = app
            .path()
            .resolve("binaries/node-runtime.exe", BaseDirectory::Resource)?;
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
    thread::spawn(move || {
        for line in BufReader::new(stderr).lines() {
            match line {
                Ok(line) => eprintln!("TeXsmith server: {line}"),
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
                return Err(io::Error::other(format!(
                    "TeXsmith server exited before becoming ready ({status})"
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
            return Err(io::Error::new(
                ErrorKind::TimedOut,
                "TeXsmith server did not become ready within 15 seconds",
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
                return Err(
                    io::Error::other("TeXsmith server stopped before becoming ready").into(),
                );
            }
        }
    }
}

pub fn run() -> tauri::Result<()> {
    let app = tauri::Builder::default()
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

            WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url.parse()?))
                .title("TeXsmith")
                .inner_size(1440.0, 900.0)
                .min_inner_size(900.0, 600.0)
                .resizable(true)
                .build()?;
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
