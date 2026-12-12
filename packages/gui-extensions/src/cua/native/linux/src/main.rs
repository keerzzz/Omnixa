// Phase 3-Spike Linux native CUA helper (zero external crates).
// Security invariants:
// 1. PR_SET_PDEATHSIG(SIGKILL) on startup: helper self-destructs if Broker exits.
// 2. Reads 256-bit capabilityToken exclusively from private stdin pipe (never argv/env/disk).
// 3. Binds Broker-owned 0700 random UDS path with 0600 permissions.
// 4. Rejects any same-UID caller without constant-time token match (`UNAUTHORIZED_CALLER`).
// 5. Immediately drops listener & unlinks UDS path the instant Broker authenticates.
// 6. Implements real Tier 1 (AT-SPI2 AccessibleAction / EditableText) and Tier 3 (XTest)
//    with empirical X11 focus-window & pointer-coordinate before/after measurements.

use std::env;
use std::ffi::{c_char, c_int, c_uint, c_ulong, c_void, CStr, CString};
use std::fs;
use std::io::{self, BufRead, BufReader, Write};
use std::os::unix::fs::PermissionsExt;
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::Path;
use std::ptr;
use std::thread;
use std::time::Duration;

const PR_SET_PDEATHSIG: c_int = 1;
const SIGKILL: c_ulong = 9;
const ATSPI_COORD_TYPE_SCREEN: c_int = 0;

#[repr(C)]
struct AtspiRect {
    x: c_int,
    y: c_int,
    width: c_int,
    height: c_int,
}

#[link(name = "c")]
extern "C" {
    fn prctl(option: c_int, arg2: c_ulong, arg3: c_ulong, arg4: c_ulong, arg5: c_ulong) -> c_int;
}

#[link(name = "X11")]
extern "C" {
    fn XOpenDisplay(display_name: *const c_char) -> *mut c_void;
    fn XCloseDisplay(display: *mut c_void) -> c_int;
    fn XDefaultRootWindow(display: *mut c_void) -> c_ulong;
    fn XGetInputFocus(display: *mut c_void, focus_return: *mut c_ulong, revert_to_return: *mut c_int) -> c_int;
    fn XQueryPointer(
        display: *mut c_void,
        w: c_ulong,
        root_return: *mut c_ulong,
        child_return: *mut c_ulong,
        root_x_return: *mut c_int,
        root_y_return: *mut c_int,
        win_x_return: *mut c_int,
        win_y_return: *mut c_int,
        mask_return: *mut c_uint,
    ) -> c_int;
    fn XFlush(display: *mut c_void) -> c_int;
    fn XSync(display: *mut c_void, discard: c_int) -> c_int;
}

#[link(name = "Xtst")]
extern "C" {
    fn XTestQueryExtension(
        display: *mut c_void,
        event_base: *mut c_int,
        error_base: *mut c_int,
        major: *mut c_int,
        minor: *mut c_int,
    ) -> c_int;
    fn XTestFakeMotionEvent(display: *mut c_void, screen: c_int, x: c_int, y: c_int, delay: c_ulong) -> c_int;
    fn XTestFakeButtonEvent(display: *mut c_void, button: c_uint, is_press: c_int, delay: c_ulong) -> c_int;
}

#[link(name = "atspi")]
extern "C" {
    fn atspi_init() -> c_int;
    fn atspi_get_desktop(i: c_int) -> *mut c_void;
    fn atspi_accessible_get_name(obj: *mut c_void, error: *mut *mut c_void) -> *mut c_char;
    fn atspi_accessible_get_role_name(obj: *mut c_void, error: *mut *mut c_void) -> *mut c_char;
    fn atspi_accessible_get_child_count(obj: *mut c_void, error: *mut *mut c_void) -> c_int;
    fn atspi_accessible_get_child_at_index(obj: *mut c_void, index: c_int, error: *mut *mut c_void) -> *mut c_void;
    fn atspi_accessible_get_action_iface(obj: *mut c_void) -> *mut c_void;
    fn atspi_accessible_get_editable_text_iface(obj: *mut c_void) -> *mut c_void;
    fn atspi_accessible_get_component_iface(obj: *mut c_void) -> *mut c_void;
    fn atspi_action_get_n_actions(obj: *mut c_void, error: *mut *mut c_void) -> c_int;
    fn atspi_action_get_action_name(obj: *mut c_void, i: c_int, error: *mut *mut c_void) -> *mut c_char;
    fn atspi_action_do_action(obj: *mut c_void, i: c_int, error: *mut *mut c_void) -> c_int;
    fn atspi_editable_text_set_text_contents(
        obj: *mut c_void,
        new_contents: *const c_char,
        error: *mut *mut c_void,
    ) -> c_int;
    fn atspi_component_get_extents(
        obj: *mut c_void,
        ctype: c_int,
        error: *mut *mut c_void,
    ) -> *mut AtspiRect;
}

#[link(name = "glib-2.0")]
extern "C" {
    fn g_free(mem: *mut c_void);
    fn g_error_free(error: *mut c_void);
}

#[link(name = "gobject-2.0")]
extern "C" {
    fn g_object_unref(object: *mut c_void);
}

struct X11State {
    focus_window: u64,
    pointer_x: i32,
    pointer_y: i32,
}

struct NodeInfo {
    node_id: String,
    app_name: String,
    window_title: String,
    role: String,
    name: String,
    actions: Vec<String>,
    editable: bool,
    x: i32,
    y: i32,
    width: i32,
    height: i32,
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff: u8 = 0;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn query_x11_state() -> X11State {
    unsafe {
        let dpy = XOpenDisplay(ptr::null());
        if dpy.is_null() {
            return X11State {
                focus_window: 0,
                pointer_x: 0,
                pointer_y: 0,
            };
        }
        let mut focus: c_ulong = 0;
        let mut revert: c_int = 0;
        XGetInputFocus(dpy, &mut focus, &mut revert);
        let root = XDefaultRootWindow(dpy);
        let mut root_ret: c_ulong = 0;
        let mut child_ret: c_ulong = 0;
        let mut root_x: c_int = 0;
        let mut root_y: c_int = 0;
        let mut win_x: c_int = 0;
        let mut win_y: c_int = 0;
        let mut mask: c_uint = 0;
        XQueryPointer(
            dpy,
            root,
            &mut root_ret,
            &mut child_ret,
            &mut root_x,
            &mut root_y,
            &mut win_x,
            &mut win_y,
            &mut mask,
        );
        XCloseDisplay(dpy);
        X11State {
            focus_window: focus as u64,
            pointer_x: root_x,
            pointer_y: root_y,
        }
    }
}

fn take_gchar(ptr_c: *mut c_char) -> String {
    if ptr_c.is_null() {
        return String::new();
    }
    unsafe {
        let text = CStr::from_ptr(ptr_c).to_string_lossy().into_owned();
        g_free(ptr_c as *mut c_void);
        text
    }
}

fn clear_gerror(err: &mut *mut c_void) {
    if !err.is_null() {
        unsafe { g_error_free(*err) };
        *err = ptr::null_mut();
    }
}

fn init_atspi_once() -> bool {
    static INIT: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *INIT.get_or_init(|| unsafe {
        let rc = atspi_init();
        rc == 0 || rc == 1
    })
}

fn walk_atspi_nodes(
    obj: *mut c_void,
    app_name: &str,
    window_title: &str,
    depth: usize,
    out: &mut Vec<NodeInfo>,
) {
    if obj.is_null() || depth > 12 || out.len() >= 120 {
        return;
    }
    unsafe {
        let mut err: *mut c_void = ptr::null_mut();
        let role = take_gchar(atspi_accessible_get_role_name(obj, &mut err));
        clear_gerror(&mut err);
        let name = take_gchar(atspi_accessible_get_name(obj, &mut err));
        clear_gerror(&mut err);

        let cur_app = if depth == 1 && !name.is_empty() {
            name.clone()
        } else {
            app_name.to_string()
        };
        let cur_win = if (role == "frame" || role == "dialog") && !name.is_empty() {
            name.clone()
        } else {
            window_title.to_string()
        };

        let mut actions = Vec::new();
        let action_iface = atspi_accessible_get_action_iface(obj);
        if !action_iface.is_null() {
            let n = atspi_action_get_n_actions(action_iface, &mut err);
            clear_gerror(&mut err);
            for i in 0..n.max(0).min(8) {
                let act = take_gchar(atspi_action_get_action_name(action_iface, i, &mut err));
                clear_gerror(&mut err);
                if !act.is_empty() {
                    actions.push(act);
                }
            }
            g_object_unref(action_iface);
        }

        let editable_iface = atspi_accessible_get_editable_text_iface(obj);
        let editable = !editable_iface.is_null();
        if !editable_iface.is_null() {
            g_object_unref(editable_iface);
        }

        let interesting = !actions.is_empty()
            || editable
            || role == "push button"
            || role == "text"
            || role == "entry"
            || role == "frame";

        if interesting && depth >= 2 {
            let mut rx = 0;
            let mut ry = 0;
            let mut rw = 0;
            let mut rh = 0;
            let comp = atspi_accessible_get_component_iface(obj);
            if !comp.is_null() {
                let rect_ptr = atspi_component_get_extents(comp, ATSPI_COORD_TYPE_SCREEN, &mut err);
                clear_gerror(&mut err);
                if !rect_ptr.is_null() {
                    rx = (*rect_ptr).x;
                    ry = (*rect_ptr).y;
                    rw = (*rect_ptr).width;
                    rh = (*rect_ptr).height;
                    g_free(rect_ptr as *mut c_void);
                }
                g_object_unref(comp);
            }
            let node_id = format!("n{}", out.len() + 1);
            out.push(NodeInfo {
                node_id,
                app_name: cur_app.clone(),
                window_title: cur_win.clone(),
                role: role.clone(),
                name: name.clone(),
                actions,
                editable,
                x: rx,
                y: ry,
                width: rw,
                height: rh,
            });
        }

        let count = atspi_accessible_get_child_count(obj, &mut err);
        clear_gerror(&mut err);
        for i in 0..count.max(0).min(64) {
            if out.len() >= 120 {
                break;
            }
            let child = atspi_accessible_get_child_at_index(obj, i, &mut err);
            clear_gerror(&mut err);
            if !child.is_null() {
                walk_atspi_nodes(child, &cur_app, &cur_win, depth + 1, out);
                g_object_unref(child);
            }
        }
    }
}

fn collect_atspi_nodes() -> Vec<NodeInfo> {
    if !init_atspi_once() {
        return Vec::new();
    }
    let mut out = Vec::new();
    unsafe {
        let desktop = atspi_get_desktop(0);
        if desktop.is_null() {
            return out;
        }
        walk_atspi_nodes(desktop, "", "", 0, &mut out);
        g_object_unref(desktop);
    }
    out
}

fn find_and_act_atspi(
    obj: *mut c_void,
    cur_app: &str,
    depth: usize,
    target_app: &str,
    target_role: &str,
    target_name: &str,
    set_text: Option<&str>,
) -> Result<bool, String> {
    if obj.is_null() || depth > 12 {
        return Ok(false);
    }
    unsafe {
        let mut err: *mut c_void = ptr::null_mut();
        let role = take_gchar(atspi_accessible_get_role_name(obj, &mut err));
        clear_gerror(&mut err);
        let name = take_gchar(atspi_accessible_get_name(obj, &mut err));
        clear_gerror(&mut err);

        let next_app = if depth == 1 && !name.is_empty() {
            name.clone()
        } else {
            cur_app.to_string()
        };

        let app_match = target_app.is_empty() || next_app == target_app;
        let role_match = target_role.is_empty() || role == target_role;
        let name_match = name == target_name;

        if depth >= 2 && app_match && role_match && name_match {
            if let Some(new_text) = set_text {
                let edit = atspi_accessible_get_editable_text_iface(obj);
                if edit.is_null() {
                    return Err("Target node does not expose AT-SPI2 EditableText interface".to_string());
                }
                let c_text = CString::new(new_text).map_err(|_| "Invalid NUL byte in text".to_string())?;
                let ok = atspi_editable_text_set_text_contents(edit, c_text.as_ptr(), &mut err);
                clear_gerror(&mut err);
                g_object_unref(edit);
                return if ok != 0 {
                    Ok(true)
                } else {
                    Err("atspi_editable_text_set_text_contents returned FALSE".to_string())
                };
            } else {
                let act = atspi_accessible_get_action_iface(obj);
                if act.is_null() {
                    return Err("Target node does not expose AT-SPI2 Action interface".to_string());
                }
                let ok = atspi_action_do_action(act, 0, &mut err);
                clear_gerror(&mut err);
                g_object_unref(act);
                return if ok != 0 {
                    Ok(true)
                } else {
                    Err("atspi_action_do_action(0) returned FALSE".to_string())
                };
            }
        }

        let count = atspi_accessible_get_child_count(obj, &mut err);
        clear_gerror(&mut err);
        for i in 0..count.max(0).min(64) {
            let child = atspi_accessible_get_child_at_index(obj, i, &mut err);
            clear_gerror(&mut err);
            if !child.is_null() {
                let res = find_and_act_atspi(
                    child,
                    &next_app,
                    depth + 1,
                    target_app,
                    target_role,
                    target_name,
                    set_text,
                );
                g_object_unref(child);
                match res {
                    Ok(true) => return Ok(true),
                    Ok(false) => {}
                    Err(e) => return Err(e),
                }
            }
        }
    }
    Ok(false)
}

fn perform_atspi_action(
    target_app: &str,
    target_role: &str,
    target_name: &str,
    set_text: Option<&str>,
) -> Result<(), String> {
    if !init_atspi_once() {
        return Err("AT-SPI2 initialization failed".to_string());
    }
    unsafe {
        let desktop = atspi_get_desktop(0);
        if desktop.is_null() {
            return Err("AT-SPI2 desktop 0 unavailable".to_string());
        }
        let res = find_and_act_atspi(desktop, "", 0, target_app, target_role, target_name, set_text);
        g_object_unref(desktop);
        match res {
            Ok(true) => Ok(()),
            Ok(false) => Err(format!(
                "AT-SPI2 target not found (app='{}', role='{}', name='{}')",
                target_app, target_role, target_name
            )),
            Err(e) => Err(e),
        }
    }
}

fn perform_xtest_click(x: i32, y: i32, button: u32) -> Result<(), String> {
    unsafe {
        let dpy = XOpenDisplay(ptr::null());
        if dpy.is_null() {
            return Err("XOpenDisplay returned NULL".to_string());
        }
        let mut ev: c_int = 0;
        let mut err: c_int = 0;
        let mut maj: c_int = 0;
        let mut min: c_int = 0;
        if XTestQueryExtension(dpy, &mut ev, &mut err, &mut maj, &mut min) == 0 {
            XCloseDisplay(dpy);
            return Err("XTest extension unavailable on X11 display".to_string());
        }
        XTestFakeMotionEvent(dpy, -1, x, y, 0);
        XFlush(dpy);
        XTestFakeButtonEvent(dpy, button, 1, 0);
        XTestFakeButtonEvent(dpy, button, 0, 0);
        XSync(dpy, 0);
        XCloseDisplay(dpy);
    }
    Ok(())
}

fn json_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 2);
    out.push('"');
    for ch in s.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

fn format_snapshot(x11: &X11State, nodes: &[NodeInfo]) -> String {
    let mut out = format!(
        "{{\"focusWindow\":{},\"pointer\":{{\"x\":{},\"y\":{}}},\"nodes\":[",
        x11.focus_window, x11.pointer_x, x11.pointer_y
    );
    for (idx, n) in nodes.iter().enumerate() {
        if idx > 0 {
            out.push(',');
        }
        let acts: Vec<String> = n.actions.iter().map(|a| json_escape(a)).collect();
        out.push_str(&format!(
            "{{\"nodeID\":{},\"appName\":{},\"windowTitle\":{},\"role\":{},\"name\":{},\"actions\":[{}],\"editable\":{},\"rect\":{{\"x\":{},\"y\":{},\"width\":{},\"height\":{}}}}}",
            json_escape(&n.node_id),
            json_escape(&n.app_name),
            json_escape(&n.window_title),
            json_escape(&n.role),
            json_escape(&n.name),
            acts.join(","),
            if n.editable { "true" } else { "false" },
            n.x,
            n.y,
            n.width,
            n.height
        ));
    }
    out.push_str("]}");
    out
}

fn format_measurement(before: &X11State, after: &X11State) -> String {
    let focus_changed = before.focus_window != after.focus_window;
    let pointer_moved = before.pointer_x != after.pointer_x || before.pointer_y != after.pointer_y;
    format!(
        "{{\"focusBefore\":{},\"focusAfter\":{},\"focusChanged\":{},\"pointerBefore\":{{\"x\":{},\"y\":{}}},\"pointerAfter\":{{\"x\":{},\"y\":{}}},\"pointerMoved\":{}}}",
        before.focus_window,
        after.focus_window,
        if focus_changed { "true" } else { "false" },
        before.pointer_x,
        before.pointer_y,
        after.pointer_x,
        after.pointer_y,
        if pointer_moved { "true" } else { "false" }
    )
}

fn decode_json_string_at(slice: &str) -> Option<(String, usize)> {
    let mut chars = slice.char_indices().peekable();
    let (_, first) = chars.next()?;
    if first != '"' {
        return None;
    }
    let mut out = String::new();
    while let Some((idx, ch)) = chars.next() {
        if ch == '"' {
            return Some((out, idx + 1));
        }
        if ch == '\\' {
            let (_, esc) = chars.next()?;
            match esc {
                '"' => out.push('"'),
                '\\' => out.push('\\'),
                '/' => out.push('/'),
                'b' => out.push('\u{0008}'),
                'f' => out.push('\u{000C}'),
                'n' => out.push('\n'),
                'r' => out.push('\r'),
                't' => out.push('\t'),
                'u' => {
                    let mut hex = String::with_capacity(4);
                    for _ in 0..4 {
                        hex.push(chars.next()?.1);
                    }
                    let unit = u16::from_str_radix(&hex, 16).ok()?;
                    if (0xD800..=0xDBFF).contains(&unit) {
                        // High surrogate: consume trailing \uXXXX low surrogate.
                        let (_, slash) = chars.next()?;
                        let (_, u_ch) = chars.next()?;
                        if slash != '\\' || u_ch != 'u' {
                            return None;
                        }
                        let mut low_hex = String::with_capacity(4);
                        for _ in 0..4 {
                            low_hex.push(chars.next()?.1);
                        }
                        let low = u16::from_str_radix(&low_hex, 16).ok()?;
                        if !(0xDC00..=0xDFFF).contains(&low) {
                            return None;
                        }
                        let cp = 0x10000 + (((unit as u32 - 0xD800) << 10) | (low as u32 - 0xDC00));
                        out.push(char::from_u32(cp)?);
                    } else {
                        out.push(char::from_u32(unit as u32)?);
                    }
                }
                other => out.push(other),
            }
            continue;
        }
        out.push(ch);
    }
    None
}

// Proper UTF-8 & JSON escape field extractor (preserves multi-byte UTF-8 and \uXXXX escapes).
fn extract_json_string(json: &str, key: &str) -> Option<String> {
    let mut pos = 0;
    while pos < json.len() {
        let slice = &json[pos..];
        let rel = slice.find('"')?;
        let quote_pos = pos + rel;
        let (parsed, consumed) = decode_json_string_at(&json[quote_pos..])?;
        let after_key = quote_pos + consumed;
        let rest = json[after_key..].trim_start();
        if parsed == key && rest.starts_with(':') {
            let val_slice = rest[1..].trim_start();
            if val_slice.starts_with('"') {
                return decode_json_string_at(val_slice).map(|(v, _)| v);
            }
            return None;
        }
        pos = after_key;
    }
    None
}

fn extract_json_i32(json: &str, key: &str) -> Option<i32> {
    let mut pos = 0;
    while pos < json.len() {
        let slice = &json[pos..];
        let rel = slice.find('"')?;
        let quote_pos = pos + rel;
        let (parsed, consumed) = decode_json_string_at(&json[quote_pos..])?;
        let after_key = quote_pos + consumed;
        let rest = json[after_key..].trim_start();
        if parsed == key && rest.starts_with(':') {
            let val_slice = rest[1..].trim_start();
            let end = val_slice
                .find(|c: char| !c.is_ascii_digit() && c != '-')
                .unwrap_or(val_slice.len());
            return val_slice[..end].parse::<i32>().ok();
        }
        pos = after_key;
    }
    None
}

fn write_line(stream: &mut UnixStream, line: &str) -> io::Result<()> {
    stream.write_all(line.as_bytes())?;
    stream.write_all(b"\n")?;
    stream.flush()
}

fn main() {
    // Kernel-enforced suicide if parent Broker exits or crashes.
    unsafe {
        prctl(PR_SET_PDEATHSIG, SIGKILL, 0, 0, 0);
    }

    let args: Vec<String> = env::args().collect();
    let mut socket_path: Option<String> = None;
    let mut drop_marker: Option<String> = None;
    let mut i = 1;
    while i < args.len() {
        if args[i] == "--socket" && i + 1 < args.len() {
            socket_path = Some(args[i + 1].clone());
            i += 2;
            continue;
        }
        if args[i] == "--test-drop-after-receive" && i + 1 < args.len() {
            drop_marker = Some(args[i + 1].clone());
            i += 2;
            continue;
        }
        i += 1;
    }

    let socket_path = match socket_path {
        Some(p) => p,
        None => {
            eprintln!("Missing --socket argument");
            std::process::exit(2);
        }
    };

    // Read 256-bit capability token strictly from private stdin pipe.
    let mut expected_token = String::new();
    if io::stdin().read_line(&mut expected_token).is_err() {
        eprintln!("Failed reading capability token from stdin");
        std::process::exit(2);
    }
    let expected_token = expected_token.trim().to_string();
    if expected_token.len() < 32 {
        eprintln!("Capability token too short");
        std::process::exit(2);
    }

    let _ = fs::remove_file(&socket_path);
    let listener = match UnixListener::bind(&socket_path) {
        Ok(l) => l,
        Err(err) => {
            eprintln!("Failed binding UDS {}: {}", socket_path, err);
            std::process::exit(1);
        }
    };
    if let Err(err) = fs::set_permissions(&socket_path, fs::Permissions::from_mode(0o600)) {
        eprintln!("Failed setting 0600 on socket: {}", err);
        std::process::exit(1);
    }

    // Signal Broker that socket is bound and ready.
    println!("READY");
    let _ = io::stdout().flush();

    // Accept until the sole Broker authenticates with the exact 256-bit capability token.
    let mut broker_stream: Option<UnixStream> = None;
    for incoming in listener.incoming() {
        let mut stream = match incoming {
            Ok(s) => s,
            Err(_) => continue,
        };
        let mut reader = BufReader::new(match stream.try_clone() {
            Ok(s) => s,
            Err(_) => continue,
        });
        let mut first_line = String::new();
        if reader.read_line(&mut first_line).is_err() {
            continue;
        }
        let op = extract_json_string(&first_line, "op").unwrap_or_default();
        let token = extract_json_string(&first_line, "token").unwrap_or_default();
        let id = extract_json_string(&first_line, "id").unwrap_or_else(|| "__auth__".to_string());
        if op == "auth" && constant_time_eq(token.as_bytes(), expected_token.as_bytes()) {
            let _ = write_line(&mut stream, &format!("{{\"id\":{},\"ok\":true}}", json_escape(&id)));
            broker_stream = Some(stream);
            break;
        }
        let _ = write_line(
            &mut stream,
            &format!(
                "{{\"id\":{},\"ok\":false,\"code\":\"UNAUTHORIZED_CALLER\",\"message\":\"Invalid capability token\"}}",
                json_escape(&id)
            ),
        );
    }

    // Drop listener and unlink socket path immediately so no other process can ever connect.
    drop(listener);
    let _ = fs::remove_file(Path::new(&socket_path));

    let mut stream = match broker_stream {
        Some(s) => s,
        None => std::process::exit(1),
    };
    let mut reader = BufReader::new(match stream.try_clone() {
        Ok(s) => s,
        Err(_) => std::process::exit(1),
    });

    let mut line = String::new();
    loop {
        line.clear();
        match reader.read_line(&mut line) {
            Ok(0) => break, // Broker disconnected -> exit cleanly.
            Ok(_) => {}
            Err(_) => break,
        }
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let id = extract_json_string(trimmed, "id").unwrap_or_default();
        let op = extract_json_string(trimmed, "op").unwrap_or_default();

        if op == "observe" {
            let x11 = query_x11_state();
            let nodes = collect_atspi_nodes();
            let snap = format_snapshot(&x11, &nodes);
            let resp = format!("{{\"id\":{},\"ok\":true,\"snapshot\":{}}}", json_escape(&id), snap);
            if write_line(&mut stream, &resp).is_err() {
                break;
            }
            continue;
        }

        if op == "act" {
            if let Some(ref marker) = drop_marker {
                let _ = fs::OpenOptions::new()
                    .create(true)
                    .append(true)
                    .open(marker)
                    .and_then(|mut f| writeln!(f, "{}", id));
                // Simulate crash/drop right after receiving action without replying.
                std::process::exit(0);
            }

            let kind = extract_json_string(trimmed, "kind").unwrap_or_default();
            let before = query_x11_state();
            let result = match kind.as_str() {
                "atspi_click" => {
                    let app = extract_json_string(trimmed, "appName").unwrap_or_default();
                    let role = extract_json_string(trimmed, "role").unwrap_or_default();
                    let name = extract_json_string(trimmed, "name").unwrap_or_default();
                    perform_atspi_action(&app, &role, &name, None)
                }
                "atspi_set_text" => {
                    let app = extract_json_string(trimmed, "appName").unwrap_or_default();
                    let role = extract_json_string(trimmed, "role").unwrap_or_default();
                    let name = extract_json_string(trimmed, "name").unwrap_or_default();
                    let text = extract_json_string(trimmed, "text").unwrap_or_default();
                    perform_atspi_action(&app, &role, &name, Some(&text))
                }
                "xtest_click" => {
                    let x = extract_json_i32(trimmed, "x").unwrap_or(0);
                    let y = extract_json_i32(trimmed, "y").unwrap_or(0);
                    let button = extract_json_i32(trimmed, "button").unwrap_or(1).max(1) as u32;
                    perform_xtest_click(x, y, button)
                }
                _ => Err(format!("Unsupported action kind '{}'", kind)),
            };

            // Give X11 / GTK main loop a brief window to settle before post-action measurement.
            thread::sleep(Duration::from_millis(40));
            let after = query_x11_state();
            let measurement = format_measurement(&before, &after);

            let resp = match result {
                Ok(()) => format!(
                    "{{\"id\":{},\"ok\":true,\"measurement\":{}}}",
                    json_escape(&id),
                    measurement
                ),
                Err(msg) => format!(
                    "{{\"id\":{},\"ok\":false,\"code\":\"ACTION_FAILED\",\"message\":{},\"measurement\":{}}}",
                    json_escape(&id),
                    json_escape(&msg),
                    measurement
                ),
            };
            if write_line(&mut stream, &resp).is_err() {
                break;
            }
            continue;
        }

        let resp = format!(
            "{{\"id\":{},\"ok\":false,\"code\":\"INVALID_ARGUMENT\",\"message\":\"Unknown op\"}}",
            json_escape(&id)
        );
        if write_line(&mut stream, &resp).is_err() {
            break;
        }
    }
}
