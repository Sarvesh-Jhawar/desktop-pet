use serde::Serialize;
use std::time::Duration;
use tauri::{AppHandle, Emitter};

pub const POLL_INTERVAL: Duration = Duration::from_secs(3);
pub const EVENT_NAME: &str = "os-context-update";

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OsContext {
    pub process_name: String,
    pub window_title: String,
    pub is_fullscreen: bool,
    pub is_on_call: bool,
}

const CALL_PROCESSES: [&str; 3] = ["zoom.exe", "ms-teams.exe", "discord.exe"];
const CALL_TITLES: [&str; 4] = ["meet -", "discord", "huddle", "zoom meeting"];

pub fn is_call(process_name: &str, window_title: &str) -> bool {
    let process = process_name.to_lowercase();
    let title = window_title.to_lowercase();
    CALL_PROCESSES.iter().any(|name| process == *name)
        || CALL_TITLES.iter().any(|pattern| title.contains(pattern))
}

#[cfg(windows)]
pub fn capture() -> OsContext {
    use windows::core::PWSTR;
    use windows::Win32::Foundation::{CloseHandle, HWND};
    use windows::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
        PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use windows::Win32::UI::Shell::{
        SHQueryUserNotificationState, QUNS_BUSY, QUNS_PRESENTATION_MODE,
        QUNS_RUNNING_D3D_FULL_SCREEN,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        GetForegroundWindow, GetWindowTextW, GetWindowThreadProcessId,
    };

    let is_fullscreen = unsafe { SHQueryUserNotificationState() }
        .map(|state| {
            state == QUNS_BUSY
                || state == QUNS_RUNNING_D3D_FULL_SCREEN
                || state == QUNS_PRESENTATION_MODE
        })
        .unwrap_or(false);

    let hwnd: HWND = unsafe { GetForegroundWindow() };
    let mut window_title = String::new();
    let mut process_name = String::new();

    if !hwnd.0.is_null() {
        let mut title = [0u16; 512];
        let length = unsafe { GetWindowTextW(hwnd, &mut title) };
        if length > 0 {
            window_title = String::from_utf16_lossy(&title[..length as usize]);
        }

        let mut pid = 0u32;
        unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) };
        if pid != 0 {
            if let Ok(process) = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) } {
                let mut path = [0u16; 1024];
                let mut size = path.len() as u32;
                let queried = unsafe {
                    QueryFullProcessImageNameW(
                        process,
                        PROCESS_NAME_WIN32,
                        PWSTR(path.as_mut_ptr()),
                        &mut size,
                    )
                };
                if queried.is_ok() {
                    let full_path = String::from_utf16_lossy(&path[..size as usize]);
                    process_name = full_path
                        .rsplit(['\\', '/'])
                        .next()
                        .unwrap_or_default()
                        .to_string();
                }
                let _ = unsafe { CloseHandle(process) };
            }
        }
    }

    let is_on_call = is_call(&process_name, &window_title);
    OsContext { process_name, window_title, is_fullscreen, is_on_call }
}

#[cfg(not(windows))]
pub fn capture() -> OsContext {
    OsContext::default()
}

pub fn spawn_monitor(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut last: Option<OsContext> = None;
        loop {
            let current = tauri::async_runtime::spawn_blocking(capture)
                .await
                .unwrap_or_default();
            if last.as_ref() != Some(&current) {
                let _ = app.emit(EVENT_NAME, &current);
                last = Some(current);
            }
            tokio_sleep(POLL_INTERVAL).await;
        }
    });
}

async fn tokio_sleep(duration: Duration) {
    tauri::async_runtime::spawn_blocking(move || std::thread::sleep(duration))
        .await
        .ok();
}

#[cfg(test)]
mod tests {
    use super::is_call;

    #[test]
    fn detects_calls_by_process_or_title() {
        assert!(is_call("Zoom.exe", ""));
        assert!(is_call("chrome.exe", "Meet - abc-defg-hij"));
        assert!(!is_call("code.exe", "main.rs"));
    }
}
