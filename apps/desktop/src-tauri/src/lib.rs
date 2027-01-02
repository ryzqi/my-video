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
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::Manager;

struct LocalState {
    root: PathBuf,
    queue: Arc<Mutex<()>>,
    active_pid: Arc<AtomicU32>,
    discovery: Arc<Mutex<()>>,
    discovery_pid: Arc<AtomicU32>,
    agent_active: Arc<AtomicBool>,
    agent_enabled: Arc<AtomicBool>,
    agent_error: Arc<Mutex<Option<String>>>,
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
    let production = args.first().is_some_and(|a| a == "--produce");
    // 启动时平台缓存与首页资料共用本地队列，排队读取。只有实际浏览器操作需要立即拒绝并发。
    let platform_task = args.first().is_some_and(|a| a == "--platform-data")
        && input.as_ref().and_then(|v| v.get("action")).and_then(Value::as_str) != Some("read");
    let agent = args.first().is_some_and(|a| matches!(a.as_str(), "--agent-startup" | "--agent-resume" | "--agent-finish" | "--trends-refresh" | "--trends-retry"));
    let _guard = if production || platform_task || agent {
        queue.try_lock().map_err(|_| "本地任务进行中，请稍后再试")?
    } else {
        queue.lock().map_err(|_| "任务锁异常，请重启工作台")?
    };
    // 探测 30 秒 + 抽音 5 分钟 + 识别 30 分钟 + 抽帧 1 分钟，留出清理和回执时间。
    // 先由 Node 的分步超时收尾并释放项目锁，桌面仅作最后兜底。
    let timeout = match input
        .as_ref()
        .and_then(|v| v.get("action"))
        .and_then(Value::as_str)
    {
        _ if production || agent => Duration::from_secs(170 * 60),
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
    if production || agent {
        let home = std::env::var_os("USERPROFILE").ok_or("未找到当前 Windows 用户目录")?;
        command.env(
            if agent {
                "WORKBENCH_AGENT_PROFILE"
            } else {
                "WORKBENCH_PRODUCTION_PROFILE"
            },
            PathBuf::from(home).join(".pi/agent"),
        );
    }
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
async fn platform_data(request: Value, state: tauri::State<'_, LocalState>) -> Result<Value, String> {
    let root = state.root.clone();
    let read = request.get("action").and_then(Value::as_str) == Some("read");
    if !read && state.agent_active.load(Ordering::SeqCst) { return Err("Agent 正在操作浏览器，请等待完成".into()); }
    let queue = if read { state.queue.clone() } else { state.discovery.clone() };
    let pid = if read { state.active_pid.clone() } else { state.discovery_pid.clone() };
    tauri::async_runtime::spawn_blocking(move || {
        invoke_node(root, queue, pid, vec!["--platform-data".into()], Some(request))
    })
    .await
    .map_err(|_| "平台数据读取异常".to_string())?
}
#[tauri::command]
async fn produce_episode(
    request: Value,
    state: tauri::State<'_, LocalState>,
) -> Result<Value, String> {
    if state.agent_active.load(Ordering::SeqCst) {
        return Err("Agent 正在执行今日任务，请等待完成后再制作".into());
    }
    if request.get("confirmed").and_then(Value::as_bool) != Some(true) {
        return Err("请确认本次 Pi 制作及预发布范围".into());
    }
    let root = state.root.clone();
    let queue = state.queue.clone();
    let pid = state.active_pid.clone();
    tauri::async_runtime::spawn_blocking(move || {
        invoke_node(root, queue, pid, vec!["--produce".into()], Some(request))
    })
    .await
    .map_err(|_| "Pi 制作任务异常".to_string())?
}
#[tauri::command]
fn production_progress(state: tauri::State<'_, LocalState>) -> Result<Value, String> {
    let file = state.root.join(".workbench/production-progress.json");
    if !file.exists() {
        return Ok(Value::Null);
    }
    let file = checked(&state.root, ".workbench/production-progress.json")?;
    if fs::metadata(&file).map_err(|_| "无法读取制作进度")?.len() > 4096 {
        return Err("制作进度回执过大".into());
    }
    serde_json::from_slice(&fs::read(file).map_err(|_| "无法读取制作进度")?)
        .map_err(|_| "制作进度回执无效".into())
}
fn run_agent(state: &LocalState, command: &'static str) -> Result<(), String> {
    if state.agent_active.swap(true, Ordering::SeqCst) { return Err("Agent 任务仍在执行".into()); }
    let root = state.root.clone();
    let queue = state.discovery.clone();
    let pid = state.discovery_pid.clone();
    let active = state.agent_active.clone();
    let enabled = state.agent_enabled.clone();
    let error = state.agent_error.clone();
    if let Ok(mut value) = error.lock() { *value = None; }
    thread::spawn(move || {
        let result = invoke_node(root, queue, pid, vec![command.into(), "--status-only".into()], None);
        match result {
            Ok(value) if value.get("ok") == Some(&json!(true)) => {
                enabled.store(value.pointer("/data/enabled").and_then(Value::as_bool).unwrap_or(false), Ordering::SeqCst);
            }
            other => {
                let message = match other {
                    Err(message) => message,
                    Ok(value) => value.get("error").and_then(Value::as_str).unwrap_or("Agent 未返回有效回执").to_string(),
                };
                if let Ok(mut value) = error.lock() { *value = Some(message); }
            }
        }
        active.store(false, Ordering::SeqCst);
    });
    Ok(())
}
fn trends_due(root: &Path) -> bool {
    let config = checked(root, "config/workbench.local.json").ok()
        .and_then(|p| fs::read(p).ok()).and_then(|data| serde_json::from_slice::<Value>(&data).ok());
    let Some(config) = config else { return false; };
    if config.get("agentEnabled") == Some(&json!(false)) || config.get("trendMonitorEnabled") == Some(&json!(false))
        || config.get("practiceAgentEnabled") != Some(&json!(true)) || config.get("browserEnabled") != Some(&json!(true))
        || config.get("egoGuideVerified") != Some(&json!(true)) { return false; }
    if !root.join(".workbench/trend-monitor.json").exists() { return true; }
    let next = checked(root, ".workbench/trend-monitor.json").ok()
        .filter(|p| fs::metadata(p).is_ok_and(|m| m.len() <= 2_500_000))
        .and_then(|p| fs::read(p).ok()).and_then(|data| serde_json::from_slice::<Value>(&data).ok())
        .and_then(|v| v.get("nextCheckAt").and_then(Value::as_u64));
    next.is_some_and(|next| SystemTime::now().duration_since(UNIX_EPOCH).is_ok_and(|elapsed| elapsed.as_millis() >= next as u128))
}
// 两份资料由 Node 原子替换。版本只在当前窗口中使用，不另存工作区副本。
fn agent_file(root: &Path, name: &str, limit: u64) -> Result<(Option<PathBuf>, String), String> {
    if !root.join(name).try_exists().map_err(|_| format!("无法检查 {name}"))? {
        return Ok((None, "-".into()));
    }
    let path = checked(root, name)?;
    let meta = fs::metadata(&path).map_err(|_| format!("无法读取 {name}"))?;
    if meta.len() > limit {
        return Err(format!("{name} 超过大小限制"));
    }
    let modified = meta.modified().map_err(|_| format!("无法读取 {name} 修改时间"))?;
    let stamp = modified.duration_since(UNIX_EPOCH).map_err(|_| "资料修改时间异常")?;
    Ok((Some(path), format!("{}:{}", stamp.as_nanos(), meta.len())))
}
#[tauri::command]
fn agent_state(state: tauri::State<'_, LocalState>, revision: Option<String>) -> Result<Value, String> {
    let mut response = json!({
        "active": state.agent_active.load(Ordering::SeqCst),
        "enabled": state.agent_enabled.load(Ordering::SeqCst),
        "error": state.agent_error.lock().map_err(|_| "Agent 状态不可读")?.clone(),
        "workspace": null
    });
    let (workflow, run_version) = agent_file(&state.root, ".workbench/agent-workflow.json", 16_000_000)?;
    let (trends, trend_version) = agent_file(&state.root, ".workbench/trend-monitor.json", 2_500_000)?;
    let version = format!("{run_version}/{trend_version}");
    let unchanged = revision.as_ref() == Some(&version);
    response["revision"] = Value::String(version);
    if unchanged {
        return Ok(response);
    }
    let mut workspace = if let Some(path) = workflow {
        serde_json::from_slice::<Value>(&fs::read(path).map_err(|_| "无法读取 Agent 资料")?).map_err(|_| "Agent 资料格式异常")?
    } else {
        json!({"version":1,"run":null,"reviews":[],"peers":[],"topics":[],"inputs":{"platform":null,"feed":null,"evidence":[],"inspectComplete":false}})
    };
    if !workspace.is_object() {
        return Err("Agent 资料格式异常".into());
    }
    if let Some(path) = trends {
        workspace["trends"] = serde_json::from_slice::<Value>(&fs::read(path).map_err(|_| "无法读取热点资料")?).map_err(|_| "热点资料格式异常")?;
    }
    response["workspace"] = workspace;
    Ok(response)
}
#[tauri::command]
fn resume_agent(state: tauri::State<'_, LocalState>) -> Result<(), String> {
    run_agent(&state, "--agent-resume")
}
#[tauri::command]
fn finish_agent(state: tauri::State<'_, LocalState>) -> Result<(), String> {
    run_agent(&state, "--agent-finish")
}
#[tauri::command]
fn retry_trends(state: tauri::State<'_, LocalState>) -> Result<(), String> {
    run_agent(&state, "--trends-retry")
}
#[tauri::command]
fn open_delivery(
    date: String,
    id: String,
    state: tauri::State<'_, LocalState>,
) -> Result<(), String> {
    if date.len() != 10
        || !date.bytes().all(|c| c.is_ascii_digit() || c == b'-')
        || id.is_empty()
        || !id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
    {
        return Err("交付标识无效".into());
    }
    let folder = state.root.join("output").join(date).join(id);
    let path = fs::canonicalize(&folder).map_err(|_| "未找到交付目录")?;
    if path != folder || !path.is_dir() {
        return Err("不是项目内的交付目录".into());
    }
    explore(path.to_string_lossy().trim_start_matches(r"\\?\"))
}
#[tauri::command]
fn open_source(url: String) -> Result<(), String> {
    let source = tauri::Url::parse(&url).map_err(|_| "来源地址无效")?;
    if !matches!(source.scheme(), "https" | "http")
        || !source.username().is_empty()
        || source.password().is_some()
        || !source.has_host()
        || url.len() > 2048
    {
        return Err("只允许无凭据的公开网页链接".into());
    }
    explore(source.as_str())
}
fn explore(target: &str) -> Result<(), String> {
    let system = std::env::var_os("SystemRoot").ok_or("未找到资源管理器")?;
    Command::new(PathBuf::from(system).join("explorer.exe"))
        .arg(target)
        .spawn()
        .map_err(|_| "无法打开本地资源管理器")?;
    Ok(())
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
fn workspace_ready(window: tauri::WebviewWindow, active: bool) -> Result<(), String> {
    let title = if active {
        "创作者工作台 · Agent 正在执行，请勿关闭软件"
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
            discovery: Arc::new(Mutex::new(())),
            discovery_pid: Arc::new(AtomicU32::new(0)),
            agent_active: Arc::new(AtomicBool::new(false)),
            agent_enabled: Arc::new(AtomicBool::new(true)),
            agent_error: Arc::new(Mutex::new(None)),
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
            run_agent(&app.state::<LocalState>(), "--agent-startup")?;
            let handle = app.handle().clone();
            thread::spawn(move || loop {
                thread::sleep(Duration::from_secs(60));
                let state = handle.state::<LocalState>();
                if !state.agent_active.load(Ordering::SeqCst) && state.queue.try_lock().is_ok()
                    && state.discovery.try_lock().is_ok() && trends_due(&state.root) {
                    let _ = run_agent(&state, "--trends-refresh");
                }
            });
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                // 强杀会跳过 Node 的 finally，留下无法安全判定归属的外部任务锁。
                let state = window.state::<LocalState>();
                if state.agent_active.load(Ordering::SeqCst) || matches!(
                    state.queue.try_lock(),
                    Err(std::sync::TryLockError::WouldBlock)
                ) || matches!(
                    state.discovery.try_lock(),
                    Err(std::sync::TryLockError::WouldBlock)
                ) {
                    api.prevent_close();
                    let _ = window.set_title("创作者工作台 · Agent 正在执行，请勿关闭软件");
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            workbench,
            workbench_media,
            platform_data,
            produce_episode,
            production_progress,
            open_delivery,
            open_source,
            workspace_ready,
            agent_state,
            resume_agent,
            retry_trends,
            finish_agent
        ])
        .build(tauri::generate_context!())
        .expect("工作台无法启动；请核对 WebView2 和本地构建环境");
    app.run(move |app, event| {
        if matches!(event, tauri::RunEvent::Exit) {
            let state = app.state::<LocalState>();
            kill_tree(state.active_pid.load(Ordering::SeqCst));
            kill_tree(state.discovery_pid.load(Ordering::SeqCst));
        }
    });
}
