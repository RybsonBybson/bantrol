use crate::settings::{AppState, Settings, StreamTune};
use axum::{
    Router,
    extract::{
        State,
        ws::{Message, WebSocket, WebSocketUpgrade},
    },
    http::StatusCode,
    response::IntoResponse,
    routing::get,
};
use enigo::{Axis, Button, Coordinate, Direction, Enigo, Key, Keyboard, Mouse};
use futures_util::{SinkExt, StreamExt};
use serde_json::{Value, json};
use std::net::UdpSocket;
use std::sync::Arc;
use std::sync::atomic::Ordering;
use std::time::{Duration, Instant};
use tokio::sync::{broadcast, mpsc, oneshot};

#[derive(Clone)]
struct Ctx {
    state: Arc<AppState>,
    frames: broadcast::Sender<Arc<Vec<u8>>>,
}

/// Start the local Wi-Fi server. Safe to call when the server is already running.
pub async fn start(state: Arc<AppState>) -> Result<(), String> {
    if state.running.load(Ordering::SeqCst) {
        return Ok(());
    }

    let settings = state.current_settings();
    let address = format!("{}:{}", settings.bind_address, settings.port);
    let listener = tokio::net::TcpListener::bind(&address)
        .await
        .map_err(|error| format!("Nie można otworzyć portu {address}: {error}"))?;
    let bound_port = listener
        .local_addr()
        .map(|value| value.port())
        .unwrap_or(settings.port);

    let (frame_tx, _receiver) = broadcast::channel(4);
    let (shutdown_tx, shutdown_rx) = oneshot::channel();

    {
        let mut guard = state
            .shutdown
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        *guard = Some(shutdown_tx);
    }
    {
        let mut guard = state
            .frame_tx
            .write()
            .unwrap_or_else(|error| error.into_inner());
        *guard = Some(frame_tx.clone());
    }
    {
        let mut port = state
            .port
            .write()
            .unwrap_or_else(|error| error.into_inner());
        *port = bound_port;
    }
    {
        let mut error = state
            .last_error
            .write()
            .unwrap_or_else(|error| error.into_inner());
        *error = None;
    }
    state.running.store(true, Ordering::SeqCst);

    let ctx = Ctx {
        state: state.clone(),
        frames: frame_tx.clone(),
    };
    // Only the mobile app connects here. Browsers are intentionally rejected so
    // the desktop never exposes a web controller.
    let router = Router::new()
        .route("/ws", get(ws_handler))
        .fallback(not_found)
        .with_state(ctx);

    let server_state = state.clone();
    tauri::async_runtime::spawn(async move {
        let result = axum::serve(listener, router)
            .with_graceful_shutdown(async move {
                let _ = shutdown_rx.await;
            })
            .await;
        server_state.running.store(false, Ordering::SeqCst);
        server_state.reset_clients();
        if let Err(error) = result {
            if let Ok(mut slot) = server_state.last_error.write() {
                *slot = Some(error.to_string());
            }
        }
    });

    spawn_capture_loop(state.clone(), frame_tx);
    spawn_discovery(state);
    Ok(())
}

/// Answers the phone's local-network discovery ping, so a 6-digit code can be
/// used even before the first QR scan. The pairing code itself is never sent.
fn spawn_discovery(state: Arc<AppState>) {
    if state.discovery_started.swap(true, Ordering::SeqCst) {
        return;
    }

    std::thread::spawn(move || {
        let socket = match UdpSocket::bind(("0.0.0.0", 47823)) {
            Ok(socket) => socket,
            Err(_) => {
                state.discovery_started.store(false, Ordering::SeqCst);
                return;
            }
        };
        let _ = socket.set_read_timeout(Some(Duration::from_millis(700)));

        loop {
            let mut buffer = [0u8; 64];
            match socket.recv_from(&mut buffer) {
                Ok((length, address)) => {
                    if &buffer[..length] != b"BANTROL_DISCOVER" {
                        continue;
                    }
                    if !state.running.load(Ordering::SeqCst) {
                        continue;
                    }
                    let port = *state.port.read().unwrap_or_else(|error| error.into_inner());
                    let reply = json!({
                        "app": "bantrol",
                        "name": crate::settings::device_name(),
                        "port": port,
                    });
                    let _ = socket.send_to(reply.to_string().as_bytes(), address);
                }
                Err(error)
                    if error.kind() == std::io::ErrorKind::WouldBlock
                        || error.kind() == std::io::ErrorKind::TimedOut =>
                {
                    continue;
                }
                Err(_) => break,
            }
        }

        state.discovery_started.store(false, Ordering::SeqCst);
    });
}

/// Ask the server and the capture loop to stop.
pub fn stop(state: &AppState) {
    state.running.store(false, Ordering::SeqCst);
    if let Some(sender) = state
        .shutdown
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .take()
    {
        let _ = sender.send(());
    }
    state.reset_clients();
    if let Ok(mut slot) = state.frame_tx.write() {
        *slot = None;
    }
    if let Ok(mut latest) = state.latest_frame.write() {
        *latest = None;
    }
}

async fn not_found() -> impl IntoResponse {
    (
        StatusCode::NOT_FOUND,
        "Połącz się przez aplikację Bantrol na telefonie.",
    )
}

async fn ws_handler(ws: WebSocketUpgrade, State(ctx): State<Ctx>) -> impl IntoResponse {
    ws.on_upgrade(move |socket| handle_socket(socket, ctx))
}

async fn handle_socket(socket: WebSocket, ctx: Ctx) {
    let (mut sender, mut receiver) = socket.split();

    let first = match receiver.next().await {
        Some(Ok(Message::Text(text))) => text.to_string(),
        _ => return,
    };
    let hello: Value = match serde_json::from_str(&first) {
        Ok(value) => value,
        Err(_) => return,
    };

    if hello["type"].as_str() != Some("hello") {
        let _ = send_error(&mut sender, "Oczekiwano komunikatu powitalnego.").await;
        return;
    }

    let device = hello["name"]
        .as_str()
        .map(|value| value.trim())
        .filter(|value| !value.is_empty())
        .unwrap_or("Telefon")
        .chars()
        .take(48)
        .collect::<String>();

    let device_id = hello["deviceId"]
        .as_str()
        .map(|value| value.trim())
        .filter(|value| !value.is_empty())
        .map(|value| value.chars().take(64).collect::<String>())
        .unwrap_or_else(|| device.clone());

    let settings = ctx.state.current_settings();
    let mut authorized = !settings.require_pairing;

    // A phone the user already trusted may reconnect with its saved token,
    // skipping the pairing code entirely.
    if !authorized {
        if let Some(token) = hello["token"]
            .as_str()
            .map(str::trim)
            .filter(|value| !value.is_empty())
        {
            if ctx.state.verify_token(&device_id, token) {
                authorized = true;
                ctx.state.touch_device(&device_id);
            }
        }
    }

    if !authorized {
        let provided = hello["code"].as_str().unwrap_or("").trim();
        if !provided.is_empty() && provided == ctx.state.pairing_code() {
            authorized = true;
        }
    }

    if !authorized {
        let _ = send_error(&mut sender, "Nieprawidłowy kod parowania.").await;
        let _ = sender.close().await;
        return;
    }

    let issued_token = if settings.remember_devices {
        Some(ctx.state.remember_device(&device_id, &device))
    } else {
        None
    };

    ctx.state.add_device(device.clone());

    // A live channel lets the desktop control window talk to this phone.
    let (control_tx, mut control_rx) = mpsc::unbounded_channel::<String>();
    ctx.state.register_phone(&device_id, control_tx);

    let ready = json!({
        "type": "ready",
        "deviceName": crate::settings::device_name(),
        "inputEnabled": settings.input_enabled,
        "streamFps": settings.stream_fps,
        "clients": ctx.state.clients.load(Ordering::SeqCst),
        "token": issued_token,
        "wol": ctx.state.wol(),
    });
    if sender
        .send(Message::Text(ready.to_string().into()))
        .await
        .is_err()
    {
        ctx.state.remove_device(&device);
        return;
    }

    let mut frames = ctx.frames.subscribe();
    let mut heartbeat = tokio::time::interval(Duration::from_secs(3));
    heartbeat.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    // The phone pings every few seconds; silence for longer than this means it
    // dropped off the network. Detect that in seconds instead of waiting for
    // the operating system to tear down a dead TCP connection.
    let mut last_seen = Instant::now();

    loop {
        tokio::select! {
            _ = heartbeat.tick() => {
                if last_seen.elapsed() > Duration::from_secs(10) {
                    break;
                }
                if sender
                    .send(Message::Text(json!({ "type": "ping" }).to_string().into()))
                    .await
                    .is_err()
                {
                    break;
                }
            }
            frame = frames.recv() => {
                match frame {
                    Ok(bytes) => {
                        if sender.send(Message::Binary((*bytes).clone().into())).await.is_err() {
                            break;
                        }
                    }
                    Err(broadcast::error::RecvError::Lagged(_)) => continue,
                    Err(_) => break,
                }
            }
            control = control_rx.recv() => {
                match control {
                    Some(text) => {
                        if sender.send(Message::Text(text.into())).await.is_err() {
                            break;
                        }
                    }
                    None => break,
                }
            }
            incoming = receiver.next() => {
                match incoming {
                    Some(Ok(Message::Text(text))) => {
                        last_seen = Instant::now();
                        let kind = serde_json::from_str::<Value>(&text)
                            .ok()
                            .and_then(|value| value["type"].as_str().map(str::to_string));
                        match kind.as_deref() {
                            Some("ping") => {
                                if sender
                                    .send(Message::Text(
                                        json!({ "type": "pong" }).to_string().into(),
                                    ))
                                    .await
                                    .is_err()
                                {
                                    break;
                                }
                            }
                            Some("pong") => {}
                            _ => handle_client_message(&ctx, &device_id, &text).await,
                        }
                    }
                    Some(Ok(Message::Close(_))) | None => break,
                    Some(Err(_)) => break,
                    _ => {}
                }
            }
        }
    }

    ctx.state.unregister_phone(&device_id);
    ctx.state.remove_device(&device);
}

async fn send_error(
    sender: &mut futures_util::stream::SplitSink<WebSocket, Message>,
    message: &str,
) -> Result<(), axum::Error> {
    sender
        .send(Message::Text(
            json!({ "type": "error", "message": message })
                .to_string()
                .into(),
        ))
        .await
}

async fn handle_client_message(ctx: &Ctx, device_id: &str, text: &str) {
    let Ok(message) = serde_json::from_str::<Value>(text) else {
        return;
    };

    // The phone reports what it shows so the desktop control window can mirror
    // its current screen and offer the right shortcuts.
    if message["type"].as_str() == Some("phone_state") {
        ctx.state
            .set_phone_state(device_id, message["state"].clone());
        return;
    }

    // Opening a link is a convenience that works even when mouse and keyboard
    // input is disabled on the computer.
    if message["type"].as_str() == Some("open") {
        let url = message["url"].as_str().unwrap_or("");
        let _ = crate::power::open_url(url);
        return;
    }

    // Power actions are independent of mouse/keyboard input; the phone confirms
    // them before sending. The connection is already paired and authorised.
    if message["type"].as_str() == Some("power") {
        let action = message["action"].as_str().unwrap_or("").to_string();
        let _ = tokio::task::spawn_blocking(move || crate::power::run_power_action(&action)).await;
        return;
    }

    // Cycle which physical display is streamed. This is a preview concern, so
    // it stays available even when input is turned off.
    if message["type"].as_str() == Some("monitor") {
        ctx.state.screen_index.fetch_add(1, Ordering::SeqCst);
        return;
    }

    // The phone asks for a lighter stream when its Wi-Fi cannot keep up with
    // the preview. This is deliberately independent of input permissions: the
    // cursor must stay responsive even when the preview is reduced.
    if message["type"].as_str() == Some("tune") {
        let level = message["level"].as_u64().unwrap_or(0).min(2) as u8;
        let settings = ctx.state.current_settings();
        let tune = match level {
            1 => Some(StreamTune {
                width: settings.stream_width.min(1080),
                fps: settings.stream_fps.min(10),
                quality: settings.jpeg_quality.min(55),
            }),
            2 => Some(StreamTune {
                width: settings.stream_width.min(840),
                fps: settings.stream_fps.min(6),
                quality: settings.jpeg_quality.min(40),
            }),
            _ => None,
        };
        if let Ok(mut slot) = ctx.state.stream_tune.write() {
            *slot = tune;
        }
        return;
    }

    let settings = ctx.state.current_settings();
    if !settings.input_enabled {
        return;
    }

    match message["type"].as_str() {
        Some("pointer") => {
            let action = message["action"].as_str().unwrap_or("").to_string();
            let x = message["x"].as_f64();
            let y = message["y"].as_f64();
            let button = message["button"].as_str().unwrap_or("left").to_string();
            let dx = message["dx"].as_f64().unwrap_or(0.0);
            let dy = message["dy"].as_f64().unwrap_or(0.0);
            let screen = ctx
                .state
                .screen
                .read()
                .map(|value| *value)
                .unwrap_or((1920, 1080));
            let _ = tokio::task::spawn_blocking(move || {
                run_pointer(&action, x, y, &button, dx, dy, screen)
            })
            .await;
        }
        Some("key") => {
            let key = message["key"].as_str().unwrap_or("").to_string();
            let action = message["action"].as_str().unwrap_or("click").to_string();
            let _ = tokio::task::spawn_blocking(move || run_key(&key, &action)).await;
        }
        Some("text") => {
            let text = message["text"]
                .as_str()
                .unwrap_or("")
                .chars()
                .take(512)
                .collect::<String>();
            let _ = tokio::task::spawn_blocking(move || run_text(&text)).await;
        }
        _ => {}
    }
}

fn enigo() -> Result<Enigo, String> {
    Enigo::new(&enigo::Settings::default()).map_err(|error| error.to_string())
}

fn run_pointer(
    action: &str,
    x: Option<f64>,
    y: Option<f64>,
    button: &str,
    dx: f64,
    dy: f64,
    screen: (u32, u32),
) -> Result<(), String> {
    let mut engine = enigo()?;
    let (width, height) = (screen.0.max(1) as f64, screen.1.max(1) as f64);

    if let (Some(nx), Some(ny)) = (x, y) {
        let px = (nx.clamp(0.0, 1.0) * (width - 1.0)).round() as i32;
        let py = (ny.clamp(0.0, 1.0) * (height - 1.0)).round() as i32;
        engine
            .move_mouse(px, py, Coordinate::Abs)
            .map_err(|error| error.to_string())?;
    }

    match action {
        "move" => {}
        "click" => {
            engine
                .button(mouse_button(button), Direction::Click)
                .map_err(|error| error.to_string())?;
        }
        "double" => {
            engine
                .button(mouse_button(button), Direction::Click)
                .map_err(|error| error.to_string())?;
            std::thread::sleep(Duration::from_millis(45));
            engine
                .button(mouse_button(button), Direction::Click)
                .map_err(|error| error.to_string())?;
        }
        "down" => {
            engine
                .button(mouse_button(button), Direction::Press)
                .map_err(|error| error.to_string())?;
        }
        "up" => {
            engine
                .button(mouse_button(button), Direction::Release)
                .map_err(|error| error.to_string())?;
        }
        "scroll" => {
            let vertical = (-dy / 42.0).round() as i32;
            let horizontal = (dx / 42.0).round() as i32;
            if vertical != 0 {
                engine
                    .scroll(vertical, Axis::Vertical)
                    .map_err(|error| error.to_string())?;
            }
            if horizontal != 0 {
                engine
                    .scroll(horizontal, Axis::Horizontal)
                    .map_err(|error| error.to_string())?;
            }
        }
        _ => {}
    }
    Ok(())
}

fn mouse_button(button: &str) -> Button {
    match button {
        "right" => Button::Right,
        "middle" => Button::Middle,
        "back" => Button::Back,
        "forward" => Button::Forward,
        _ => Button::Left,
    }
}

fn run_key(name: &str, action: &str) -> Result<(), String> {
    let key = match name.to_lowercase().as_str() {
        "enter" | "return" => Key::Return,
        "backspace" => Key::Backspace,
        "escape" | "esc" => Key::Escape,
        "tab" => Key::Tab,
        "space" => Key::Space,
        "delete" | "del" => Key::Delete,
        "up" | "arrowup" => Key::UpArrow,
        "down" | "arrowdown" => Key::DownArrow,
        "left" | "arrowleft" => Key::LeftArrow,
        "right" | "arrowright" => Key::RightArrow,
        "home" => Key::Home,
        "end" => Key::End,
        "pageup" => Key::PageUp,
        "pagedown" => Key::PageDown,
        "mediaplaypause" | "playpause" | "play" | "pause" => Key::MediaPlayPause,
        "medianext" | "nexttrack" => Key::MediaNextTrack,
        "mediaprev" | "prevtrack" => Key::MediaPrevTrack,
        "volumeup" | "louder" => Key::VolumeUp,
        "volumedown" | "quieter" => Key::VolumeDown,
        "volumemute" | "mute" => Key::VolumeMute,
        "meta" | "win" | "cmd" => Key::Meta,
        "control" | "ctrl" => Key::Control,
        "alt" => Key::Alt,
        "shift" => Key::Shift,
        other => {
            let mut chars = other.chars();
            match (chars.next(), chars.next()) {
                (Some(character), None) => Key::Unicode(character),
                _ => return Ok(()),
            }
        }
    };
    let mut engine = enigo()?;
    let direction = match action {
        "down" | "press" => Direction::Press,
        "up" | "release" => Direction::Release,
        _ => Direction::Click,
    };
    engine
        .key(key, direction)
        .map_err(|error| error.to_string())
}

fn run_text(text: &str) -> Result<(), String> {
    let mut engine = enigo()?;
    engine.text(text).map_err(|error| error.to_string())
}

fn spawn_capture_loop(state: Arc<AppState>, frames: broadcast::Sender<Arc<Vec<u8>>>) {
    tauri::async_runtime::spawn(async move {
        loop {
            if !state.running.load(Ordering::SeqCst) {
                break;
            }

            let clients = state.clients.load(Ordering::SeqCst);
            if clients == 0 {
                tokio::time::sleep(Duration::from_millis(450)).await;
                continue;
            }

            let settings: Settings = state.current_settings();
            let tune = state.stream_tune.read().map(|value| *value).unwrap_or(None);
            let (width, fps, quality) = match tune {
                Some(tune) => (
                    tune.width.min(settings.stream_width),
                    tune.fps.min(settings.stream_fps),
                    tune.quality.min(settings.jpeg_quality),
                ),
                None => (
                    settings.stream_width,
                    settings.stream_fps,
                    settings.jpeg_quality,
                ),
            };

            let screen_index = state.screen_index.load(Ordering::SeqCst);
            match tokio::task::spawn_blocking(move || capture_frame(width, quality, screen_index))
                .await
            {
                Ok(Ok((jpeg, native_width, native_height))) => {
                    if let Ok(mut screen) = state.screen.write() {
                        *screen = (native_width, native_height);
                    }
                    let frame = Arc::new(jpeg);
                    if let Ok(mut latest) = state.latest_frame.write() {
                        *latest = Some(frame.clone());
                    }
                    let _ = frames.send(frame);
                }
                Ok(Err(_)) => {
                    tokio::time::sleep(Duration::from_millis(900)).await;
                }
                Err(_) => {}
            }

            let fps = fps.clamp(1, 30);
            tokio::time::sleep(Duration::from_millis(1000 / fps as u64)).await;
        }
    });
}

fn capture_frame(
    max_width: u32,
    quality: u8,
    screen_index: usize,
) -> Result<(Vec<u8>, u32, u32), String> {
    let screens = screenshots::Screen::all().map_err(|error| error.to_string())?;
    if screens.is_empty() {
        return Err("Nie wykryto żadnego ekranu.".to_string());
    }
    let index = screen_index % screens.len();
    let screen = screens
        .into_iter()
        .nth(index)
        .ok_or_else(|| "Nie wykryto żadnego ekranu.".to_string())?;
    let image = screen.capture().map_err(|error| error.to_string())?;
    let (width, height) = (image.width(), image.height());
    if width == 0 || height == 0 {
        return Err("Ekran zwrócił pusty obraz.".to_string());
    }

    let raw = image.into_raw();
    let (data, out_width, out_height) = downscale(&raw, width, height, max_width);
    let mut buffer = Vec::new();
    jpeg_encoder::Encoder::new(&mut buffer, quality.clamp(30, 90))
        .encode(
            &data,
            out_width as u16,
            out_height as u16,
            jpeg_encoder::ColorType::Rgba,
        )
        .map_err(|error| error.to_string())?;

    Ok((buffer, width, height))
}

fn downscale(raw: &[u8], width: u32, height: u32, max_width: u32) -> (Vec<u8>, u32, u32) {
    let max_width = max_width.clamp(320, 2560);
    if width <= max_width {
        return (raw.to_vec(), width, height);
    }

    let out_width = max_width;
    let out_height = ((height as f64 * (out_width as f64 / width as f64)).round() as u32).max(2);
    let mut out = vec![0u8; (out_width * out_height * 4) as usize];
    let stride = width as usize * 4;
    let out_stride = out_width as usize * 4;

    for row in 0..out_height {
        let source_row = (row as u64 * height as u64 / out_height as u64) as usize;
        let source = source_row * stride;
        let destination = row as usize * out_stride;
        for column in 0..out_width {
            let source_column = (column as u64 * width as u64 / out_width as u64) as usize * 4;
            let from = source + source_column;
            let to = destination + column as usize * 4;
            out[to..to + 4].copy_from_slice(&raw[from..from + 4]);
        }
    }

    (out, out_width, out_height)
}
