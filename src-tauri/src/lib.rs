use tauri::{
    menu::{Menu, MenuItem},
    tray::TrayIconBuilder,
    webview::WebviewWindowBuilder,
    Manager,
    WebviewUrl,
    WindowEvent,
};

mod os_context;
mod speech;

#[tauri::command]
fn open_dashboard(app: tauri::AppHandle) -> Result<(), String> {
    let dashboard = if let Some(window) = app.get_webview_window("dashboard") {
        window
    } else {
        WebviewWindowBuilder::new(
            &app,
            "dashboard",
            WebviewUrl::App("index.html#/dashboard".into()),
        )
        .title("Milly Dashboard")
        .inner_size(980.0, 720.0)
        .resizable(true)
        .decorations(true)
        .visible(true)
        .build()
        .map_err(|error| format!("Failed to create the Dashboard window: {error}"))?
    };

    dashboard
        .show()
        .map_err(|error| format!("Failed to show the Dashboard window: {error}"))?;
    dashboard
        .set_focus()
        .map_err(|error| format!("Failed to focus the Dashboard window: {error}"))?;

    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .manage(speech::SpeechEngine::default())
        .invoke_handler(tauri::generate_handler![
            open_dashboard,
            speech::speech_speak,
            speech::speech_warm,
            speech::speech_stop,
            speech::speech_is_speaking
        ])
        .setup(|app| {
            let pet_window = app.get_webview_window("main").ok_or_else(|| {
                std::io::Error::new(
                    std::io::ErrorKind::NotFound,
                    "Pet window 'main' is not configured",
                )
            })?;
            pet_window.set_background_color(Some(tauri::webview::Color(0, 0, 0, 0)))?;

            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }

            if let Some(settings_window) = app.get_webview_window("settings") {
                let window_for_close = settings_window.clone();

                settings_window.on_window_event(move |event| {
                    if let WindowEvent::CloseRequested { api, .. } = event {
                        api.prevent_close();
                        let _ = window_for_close.hide();
                    }
                });
            }

            if let Some(tasks_window) = app.get_webview_window("tasks") {
                let window_for_close = tasks_window.clone();

                tasks_window.on_window_event(move |event| {
                    if let WindowEvent::CloseRequested { api, .. } = event {
                        api.prevent_close();
                        let _ = window_for_close.hide();
                    }
                });
            }

            os_context::spawn_monitor(app.handle().clone());

            // --- System tray setup ---
            let show_item = MenuItem::with_id(app, "show", "Show Pet", true, None::<&str>)?;
            let hide_item = MenuItem::with_id(app, "hide", "Hide Pet", true, None::<&str>)?;
            let dashboard_item = MenuItem::with_id(app, "dashboard", "Open Dashboard", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&dashboard_item, &show_item, &hide_item, &quit_item])?;

            let _tray = TrayIconBuilder::new()
                .icon(app.default_window_icon().unwrap().clone())
                .menu(&menu)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => {
                        if let Some(w) = app.get_webview_window("main") {
                            let _ = w.show();
                            let _ = w.set_focus();
                        }
                    }
                    "dashboard" => {
                        if let Some(w) = app.get_webview_window("dashboard") {
                            let _ = w.show();
                            let _ = w.set_focus();
                        } else {
                            let _ = WebviewWindowBuilder::new(
                                app,
                                "dashboard",
                                WebviewUrl::App("index.html#/dashboard".into()),
                            )
                            .title("Milly Dashboard")
                            .inner_size(980.0, 720.0)
                            .resizable(true)
                            .decorations(true)
                            .visible(true)
                            .build();
                        }
                    }
                    "hide" => {
                        if let Some(w) = app.get_webview_window("main") {
                            let _ = w.hide();
                        }
                    }
                    "quit" => {
                        app.exit(0);
                    }
                    _ => {}
                })
                .build(app)?;

            Ok(())
        })
        .plugin(tauri_plugin_autostart::init(
    tauri_plugin_autostart::MacosLauncher::LaunchAgent,
    Some(vec!["--flags-unused-on-windows"]),
))
        .plugin(tauri_plugin_store::Builder::default().build())
        .plugin(tauri_plugin_notification::init())
        .build(tauri::generate_context!())
        .expect("error while running tauri application");

    app.run(|app_handle, event| {
        if let tauri::RunEvent::Exit = event {
            app_handle.state::<speech::SpeechEngine>().shutdown();
        }
    });
}
