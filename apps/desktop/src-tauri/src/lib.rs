use serde_json::{json, Value};
use std::{
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{
        atomic::{AtomicBool, AtomicU32, Ordering},
        Arc, Mutex,
    },
    thread,
    time::{Duration, Instant},
};
use tauri::Manager;

struct LocalState {
    root: PathBuf,
    queue: Arc<Mutex<()>>,
    active_pid: Arc<AtomicU32>,
}
fn hidden(command: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
}
fn kill_tree(pid: u32) {
    if pid == 0 {
        return;
    }
    #[cfg(windows)]
    {
        let system = std::env::var("SystemRoot").unwrap_or_else(|_| "C:/Windows".into());
        let mut command = Command::new(Path::new(&system).join("System32/taskkill.exe"));
        command
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        hidden(&mut command);
        let _ = command.status();
    }
    #[cfg(not(windows))]
    {
        let _ = Command::new("kill")
            .args(["-TERM", &pid.to_string()])
            .status();
    }
}
fn checked(root: &Path, suffix: &str) -> Result<PathBuf, String> {
    let path = fs::canonicalize(root.join(suffix))
        .map_err(|_| format!("项目内依赖缺失：{suffix}；先运行 workbench:setup"))?;
    if !path.starts_with(root) || !path.is_file() {
        return Err("拒绝项目外的运行依赖".into());
    }
    Ok(path)
}
fn read_capped(mut stream: impl Read, exceeded: Arc<AtomicBool>, limit: usize) -> Vec<u8> {
    let mut result = Vec::new();
    let mut buffer = [0u8; 8192];
    loop {
        match stream.read(&mut buffer) {
            Ok(0) | Err(_) => break,
            Ok(count) => {
                if result.len() + count > limit {
                    exceeded.store(true, Ordering::SeqCst);
                    break;
                }
                result.extend_from_slice(&buffer[..count]);
            }
        }
    }
    result
}
fn invoke_node(
    root: PathBuf,
    queue: Arc<Mutex<()>>,
    active_pid: Arc<AtomicU32>,
    args: Vec<String>,
    input: Option<Value>,
) -> Result<Value, String> {
    let _guard = queue.lock().map_err(|_| "任务锁异常，请重启工作台")?;
    // 探测 30 秒 + 抽音 5 分钟 + 识别 30 分钟 + 抽帧 1 分钟，留出清理和回执时间。
    // 先由 Node 的分步超时收尾并释放项目锁，桌面仅作最后兜底。
    let timeout = match input
        .as_ref()
        .and_then(|v| v.get("action"))
        .and_then(Value::as_str)
    {
        Some("transcribe" | "initialize_asr") => Duration::from_secs(40 * 60),
        _ => Duration::from_secs(10 * 60),
    };
    let payload = input
        .map(|value| serde_json::to_vec(&value))
        .transpose()
        .map_err(|_| "无法编码请求")?;
    if payload
        .as_ref()
        .is_some_and(|bytes| bytes.len() > 2_500_000)
    {
        return Err("请求超过 2.5 MB".into());
    }
    let node = checked(&root, ".tools/node/node.exe")?;
    let cli = checked(&root, "scripts/workbench/cli.ts")?;
    let mut command = Command::new(node);
    command
        .arg(cli)
        .args(args)
        .current_dir(&root)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    // 不向短进程隐式传递宿主 API 密钥、代理认证或全局 Pi 配置。
    command.env_clear();
    for key in [
        "PATH",
        "Path",
        "SystemRoot",
        "WINDIR",
        "PATHEXT",
        "COMSPEC",
        "PROCESSOR_ARCHITECTURE",
    ] {
        if let Some(value) = std::env::var_os(key) {
            command.env(key, value);
        }
    }
    command
        .env("WORKBENCH_ROOT", &root)
        .env("HOME", root.join(".workbench/home"))
        .env("USERPROFILE", root.join(".workbench/home"))
        .env("APPDATA", root.join(".workbench/home"))
        .env("LOCALAPPDATA", root.join(".workbench/home"))
        .env("TEMP", root.join(".scratch/workbench/runtime"))
        .env("TMP", root.join(".scratch/workbench/runtime"))
        .env("PI_CODING_AGENT_DIR", root.join(".workbench/pi"));
    hidden(&mut command);
    let mut child: Child = command.spawn().map_err(|_| "无法启动项目内 Node 短进程")?;
    active_pid.store(child.id(), Ordering::SeqCst);
    let exceeded = Arc::new(AtomicBool::new(false));
    let stdout = child.stdout.take().ok_or("无法打开工作台响应管道")?;
    let stderr = child.stderr.take().ok_or("无法打开诊断管道")?;
    let output_flag = exceeded.clone();
    let error_flag = exceeded.clone();
    let output_reader = thread::spawn(move || read_capped(stdout, output_flag, 32_000_000));
    let error_reader = thread::spawn(move || read_capped(stderr, error_flag, 1_000_000));
    let mut failure = None;
    if let (Some(mut stdin), Some(bytes)) = (child.stdin.take(), payload) {
        if stdin.write_all(&bytes).is_err() {
            failure = Some("写入本地任务失败");
            kill_tree(child.id());
        }
    }
    let started = Instant::now();
    while failure.is_none() {
        if exceeded.load(Ordering::SeqCst) {
            failure = Some("本地任务输出超限，已停止进程树");
            kill_tree(child.id());
            break;
        }
        if started.elapsed() > timeout {
            failure = Some("本地任务超时，已停止进程树");
            kill_tree(child.id());
            break;
        }
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) => thread::sleep(Duration::from_millis(20)),
            Err(_) => {
                failure = Some("无法读取本地任务状态");
                kill_tree(child.id());
                break;
            }
        }
    }
    let _ = child.wait();
    active_pid.store(0, Ordering::SeqCst);
    let output = output_reader.join().map_err(|_| "读取本地响应失败")?;
    let _ = error_reader.join();
    if let Some(message) = failure {
        return Err(message.into());
    }
    serde_json::from_slice(&output).map_err(|_| "本地任务未返回有效回执；没有把失败当作完成".into())
}
#[tauri::command]
async fn workbench(request: Value, state: tauri::State<'_, LocalState>) -> Result<Value, String> {
    let root = state.root.clone();
    let queue = state.queue.clone();
    let pid = state.active_pid.clone();
    tauri::async_runtime::spawn_blocking(move || {
        invoke_node(root, queue, pid, vec!["--request".into()], Some(request))
    })
    .await
    .map_err(|_| "本地任务执行器异常".to_string())?
}
#[tauri::command]
async fn workbench_media(
    case_id: String,
    frame: Option<u8>,
    state: tauri::State<'_, LocalState>,
) -> Result<String, String> {
    let root = state.root.clone();
    let queue = state.queue.clone();
    let pid = state.active_pid.clone();
    let mut args = vec!["--media".into(), case_id];
    if let Some(index) = frame {
        if index > 2 {
            return Err("无效的首帧编号".into());
        }
        args.push(index.to_string());
    }
    let value =
        tauri::async_runtime::spawn_blocking(move || invoke_node(root, queue, pid, args, None))
            .await
            .map_err(|_| "读取案例图片失败".to_string())??;
    if value.get("ok") != Some(&json!(true)) {
        return Err("该案例没有可读取的图片".into());
    }
    value
        .get("data")
        .and_then(Value::as_str)
        .map(String::from)
        .ok_or_else(|| "封面响应无效".into())
}
// 开发模式由本地启动器提供项目根；发行版只信任自己所在的目录，不跟随调用者的 cwd。
fn project_root() -> std::io::Result<PathBuf> {
    #[cfg(debug_assertions)]
    if let Some(root) = std::env::var_os("WORKBENCH_ROOT") {
        return fs::canonicalize(root);
    }
    let exe = std::env::current_exe()?;
    fs::canonicalize(exe.parent().ok_or(std::io::ErrorKind::NotFound)?)
}
#[tauri::command]
fn workspace_ready(window: tauri::WebviewWindow, dirty: bool) -> Result<(), String> {
    let title = if dirty {
        "创作者工作台 · 正文未保存"
    } else {
        "创作者工作台 · 本地资料已连接"
    };
    window
        .set_title(title)
        .map_err(|_| "无法更新窗口标题".into())
}
pub fn run() {
    let root = project_root().expect("工作台项目目录不存在");
    let pid = Arc::new(AtomicU32::new(0));
    let app = tauri::Builder::default()
        .manage(LocalState {
            root,
            queue: Arc::new(Mutex::new(())),
            active_pid: pid.clone(),
        })
        .setup(|app| {
            let root = &app.state::<LocalState>().root;
            let mut data = root.clone();
            for part in [".workbench", "webview"] {
                data.push(part);
                if !data.exists() {
                    fs::create_dir(&data)?;
                }
                if !fs::canonicalize(&data)?.starts_with(root) {
                    return Err("拒绝项目外的 WebView2 数据目录".into());
                }
            }
            tauri::WebviewWindowBuilder::from_config(app, &app.config().app.windows[0])?
                .data_directory(data)
                .build()?;
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                // 强杀会跳过 Node 的 finally，留下无法安全判定归属的外部任务锁。
                let state = window.state::<LocalState>();
                if matches!(
                    state.queue.try_lock(),
                    Err(std::sync::TryLockError::WouldBlock)
                ) {
                    api.prevent_close();
                    let _ = window.set_title("创作者工作台 · 本地任务处理中，请完成后再关闭");
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            workbench,
            workbench_media,
            workspace_ready
        ])
        .build(tauri::generate_context!())
        .expect("工作台无法启动；请核对 WebView2 和本地构建环境");
    app.run(move |app, event| {
        if matches!(event, tauri::RunEvent::Exit) {
            let state = app.state::<LocalState>();
            kill_tree(state.active_pid.load(Ordering::SeqCst));
        }
    });
}
