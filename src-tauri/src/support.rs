use crate::{NetworkRequestState, RuntimePaths};
use reqwest::blocking::Client;
use reqwest::header::{ACCEPT, RETRY_AFTER};
use semver::Version;
use serde::{Deserialize, Serialize};
use std::io::Read;
use std::time::Duration;

const SOFTWARE: &str = env!("CARGO_PKG_DESCRIPTION");
const VERSION: &str = env!("CARGO_PKG_VERSION");
const FEEDBACK_URL: &str = "https://v2.pretty-cute.info/feedback.php";
const RELEASE_API: &str = "https://api.github.com/repos/aki-sho/nexalink-monitor/releases/latest";
const RELEASE_PAGE: &str = "https://github.com/aki-sho/nexalink-monitor/releases/latest";
const MESSAGE_LIMIT: usize = 4000;
const BUGS: &[&str] = &[
    "起動・終了時の不具合",
    "機能・処理の不具合",
    "画面表示の不具合",
    "操作時の不具合",
    "動作遅延・フリーズ",
    "強制終了・クラッシュ",
    "インストール・アップデート",
    "その他",
];
const SUGGESTIONS: &[&str] = &[
    "新機能の追加",
    "既存機能の改善",
    "画面デザインの改善",
    "操作性の改善",
    "処理速度・性能の改善",
    "対応環境の拡充",
    "操作マニュアルの改善",
    "その他",
];

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SupportInfo {
    software_name: &'static str,
    version: &'static str,
    environment: String,
    license: &'static str,
    bug: &'static [&'static str],
    feedback: &'static [&'static str],
    message_limit: usize,
}

fn environment(portable: bool) -> String {
    #[cfg(windows)]
    let os = {
        let v = windows_version::OsVersion::current();
        format!("Windows {}.{} (Build {})", v.major, v.minor, v.build)
    };
    #[cfg(not(windows))]
    let os = std::env::consts::OS.to_owned();
    let edition = if portable {
        "ポータブル版"
    } else {
        "インストール版"
    };
    format!("{os} / {} / {edition}", std::env::consts::ARCH)
}

#[tauri::command]
pub fn get_support_info(paths: tauri::State<'_, RuntimePaths>) -> SupportInfo {
    SupportInfo {
        software_name: SOFTWARE,
        version: VERSION,
        environment: environment(paths.portable),
        license: include_str!("../../LICENSE"),
        bug: BUGS,
        feedback: SUGGESTIONS,
        message_limit: MESSAGE_LIMIT,
    }
}

fn client() -> Result<Client, String> {
    Client::builder()
        .https_only(true)
        .min_tls_version(reqwest::tls::Version::TLS_1_2)
        .redirect(reqwest::redirect::Policy::none())
        .retry(reqwest::retry::never())
        .user_agent(concat!("NexaLink-Monitor/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(Duration::from_secs(8))
        .timeout(Duration::from_secs(25))
        .build()
        .map_err(|_| "通信の準備に失敗しました。".into())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Feedback<'a> {
    software_name: &'static str,
    #[serde(rename = "type")]
    kind: &'a str,
    category: &'a str,
    version: &'static str,
    environment: String,
    message: &'a str,
}

fn payload<'a>(
    kind: &'a str,
    category: &'a str,
    message: &'a str,
    portable: bool,
) -> Result<Feedback<'a>, String> {
    let allowed = match kind {
        "bug" => BUGS,
        "feedback" => SUGGESTIONS,
        _ => return Err("送信種別が正しくありません。".into()),
    };
    if !allowed.contains(&category) {
        return Err("分類を選択してください。".into());
    }
    if message.trim().is_empty()
        || message.encode_utf16().count() > MESSAGE_LIMIT
        || message
            .chars()
            .any(|ch| ch.is_control() && !matches!(ch, '\r' | '\n' | '\t'))
    {
        return Err("詳細内容の文字数または使用できない文字を確認してください。".into());
    }
    Ok(Feedback {
        software_name: SOFTWARE,
        kind,
        category,
        version: VERSION,
        environment: environment(portable),
        message: message.trim(),
    })
}

fn delivery_result(status: u16, wait: Option<u32>) -> Result<(), String> {
    match status {
        204 => Ok(()),
        429 => Err(match wait.filter(|n| *n > 0) {
            Some(seconds) => {
                format!("送信制限中です。{seconds} 秒以上待ってから再送してください。")
            }
            None => "送信制限中です。しばらく待ってから再送してください。".into(),
        }),
        400 | 413 | 422 => Err("送信できませんでした。分類と詳細内容をご確認ください。".into()),
        503 => Err("通知サービスが利用できません。時間をおいてから再度お試しください。".into()),
        _ => Err(format!(
            "送信を確認できませんでした（HTTP {status}）。時間をおいてお試しください。"
        )),
    }
}

fn deliver(data: &Feedback<'_>) -> Result<(), String> {
    let response = client()?
        .post(FEEDBACK_URL)
        .json(data)
        .send()
        .map_err(|_| {
            "送信結果を確認できませんでした。インターネット接続を確認してください。".to_owned()
        })?;
    let wait = response
        .headers()
        .get(RETRY_AFTER)
        .and_then(|s| s.to_str().ok()?.parse().ok());
    delivery_result(response.status().as_u16(), wait)
}

// Independent of the network sampling guard, so monitoring continues while submitting.
#[derive(Default)]
pub struct FeedbackState(NetworkRequestState);

#[tauri::command]
pub async fn send_feedback(
    paths: tauri::State<'_, RuntimePaths>,
    state: tauri::State<'_, FeedbackState>,
    kind: String,
    category: String,
    message: String,
) -> Result<(), String> {
    let portable = paths.portable;
    let guard = state
        .0
        .acquire()
        .map_err(|_| "送信中です。完了するまでお待ちください。".to_owned())?;
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = guard;
        deliver(&payload(&kind, &category, &message, portable)?)
    })
    .await
    .map_err(|_| "送信処理が中断されました。".to_owned())?
}

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    draft: bool,
    prerelease: bool,
}

#[derive(Serialize, Debug)]
pub struct Update {
    current: &'static str,
    latest: String,
    available: bool,
}

fn compare_release(release: Release) -> Result<Update, String> {
    let tag = release.tag_name.trim();
    let latest = Version::parse(tag.strip_prefix('v').unwrap_or(tag))
        .map_err(|_| "配布バージョンを確認できませんでした。")?;
    if release.draft || release.prerelease || !latest.pre.is_empty() {
        return Err("安定版の配布情報が見つかりませんでした。".into());
    }
    let current =
        Version::parse(VERSION).map_err(|_| "実行中のバージョンを確認できませんでした。")?;
    Ok(Update {
        current: VERSION,
        latest: latest.to_string(),
        available: latest.cmp_precedence(&current).is_gt(),
    })
}

fn latest_release() -> Result<Update, String> {
    let response = client()?
        .get(RELEASE_API)
        .header(ACCEPT, "application/vnd.github+json")
        .send()
        .map_err(|_| "GitHub に接続できませんでした。インターネット接続を確認してください。")?;
    match response.status().as_u16() {
        200 => (),
        403 | 429 => {
            return Err("GitHub の照会制限中です。時間をおいてから再度お試しください。".into())
        }
        code => return Err(format!("配布情報を取得できませんでした（HTTP {code}）。")),
    }
    let release = serde_json::from_reader(response.take(1024 * 1024))
        .map_err(|_| "配布情報を読み取れませんでした。")?;
    compare_release(release)
}

#[tauri::command]
pub async fn check_update() -> Result<Update, String> {
    tauri::async_runtime::spawn_blocking(latest_release)
        .await
        .map_err(|_| "更新の確認が中断されました。".to_owned())?
}

#[tauri::command]
pub fn open_releases() -> Result<(), String> {
    #[cfg(windows)]
    {
        use std::ptr::null;
        use windows_sys::Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL};
        let url: Vec<u16> = RELEASE_PAGE.encode_utf16().chain([0]).collect();
        // Only the fixed HTTPS URL can be opened. No shell arguments or server-provided URLs.
        let result = unsafe {
            ShellExecuteW(
                std::ptr::null_mut(),
                windows_sys::w!("open"),
                url.as_ptr(),
                null(),
                null(),
                SW_SHOWNORMAL,
            )
        };
        if result as isize > 32 {
            return Ok(());
        }
    }
    Err(format!(
        "ブラウザーを開けませんでした。配布先は {RELEASE_PAGE} です。"
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn metadata_and_wire_format() {
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert_eq!(config["productName"], SOFTWARE);
        assert_eq!(config["version"], VERSION);
        assert_eq!(BUGS.len(), 8);
        assert_eq!(SUGGESTIONS.len(), 8);
        for (kind, categories) in [("bug", BUGS), ("feedback", SUGGESTIONS)] {
            for category in categories {
                let data = payload(kind, category, "一行目\n次の行", true).unwrap();
                assert!(data.environment.contains("ポータブル版"));
                assert!(data.environment.encode_utf16().count() <= 256);
                let request = client()
                    .unwrap()
                    .post(FEEDBACK_URL)
                    .json(&data)
                    .build()
                    .unwrap();
                assert_eq!(request.method(), reqwest::Method::POST);
                assert_eq!(
                    request.url().as_str(),
                    "https://v2.pretty-cute.info/feedback.php"
                );
                assert_eq!(request.headers()["content-type"], "application/json");
                let wire: serde_json::Value =
                    serde_json::from_slice(request.body().unwrap().as_bytes().unwrap()).unwrap();
                assert_eq!(
                    wire,
                    serde_json::json!({
                        "softwareName":"NexaLink Monitor", "type":kind, "version":VERSION,
                        "category":category, "environment":environment(true),"message":"一行目\n次の行"
                    })
                );
            }
        }
    }

    #[test]
    fn reject_invalid_fields_and_count_utf16() {
        assert!(payload("bug", SUGGESTIONS[0], "x", false).is_err());
        assert!(payload("feedback", BUGS[0], "x", false).is_err());
        assert!(payload("other", "その他", "x", false).is_err());
        assert!(payload("bug", "", "x", false).is_err());
        for value in ["　\n ", "a\0b", &"𠮷".repeat(2001)] {
            assert!(payload("bug", BUGS[0], value, false).is_err());
        }
        assert!(payload("bug", BUGS[0], &"𠮷".repeat(2000), false).is_ok());
    }

    #[test]
    fn only_204_confirms_delivery() {
        assert!(delivery_result(204, None).is_ok());
        for status in [200, 302, 400, 405, 413, 415, 429, 500, 503] {
            assert!(delivery_result(status, None).is_err());
        }
        assert!(delivery_result(429, Some(83))
            .unwrap_err()
            .contains("83 秒"));
    }

    #[test]
    fn stable_releases_are_compared_numerically() {
        let release = |tag: &str| Release {
            tag_name: tag.to_owned(),
            draft: false,
            prerelease: false,
        };
        assert!(!compare_release(release(VERSION)).unwrap().available);
        assert!(!compare_release(release("v1.0.0")).unwrap().available);
        assert!(compare_release(release("v100.13.2")).unwrap().available);
        for tag in ["latest", "v2.0.0-beta", "v1.0.0\nurl"] {
            assert!(compare_release(release(tag)).is_err());
        }
        assert!(compare_release(Release {
            draft: true,
            ..release("v10.0.0")
        })
        .is_err());
        assert!(compare_release(Release {
            prerelease: true,
            ..release("v10.0.0")
        })
        .is_err());
    }

    #[test]
    #[ignore = "Queries the public release API on explicit request"]
    fn live_release() {
        println!("{:?}", latest_release().unwrap());
    }

    #[test]
    #[ignore = "Checks the HTTPS transport with an empty JSON object that cannot send mail"]
    fn live_invalid_request() {
        let response = client()
            .unwrap()
            .post(FEEDBACK_URL)
            .json(&serde_json::json!({}))
            .send()
            .unwrap();
        assert_eq!(response.status().as_u16(), 400);
    }

    #[test]
    #[ignore = "Sends one real notification only with an explicit QA marker and type"]
    fn live_notification() {
        let marker = std::env::var("NEXALINK_QA_MARKER").unwrap();
        assert!(marker.len() == 16 && marker.bytes().all(|b| b.is_ascii_hexdigit()));
        let kind = std::env::var("NEXALINK_QA_TYPE").unwrap();
        let category = match kind.as_str() {
            "bug" => BUGS[2],
            "feedback" => SUGGESTIONS[6],
            _ => panic!("invalid test type"),
        };
        let message = format!(
            "【動作確認・対応不要】NexaLink Monitor の通知テストです。\n確認番号 NLM{marker}"
        );
        let data = payload(&kind, category, &message, true).unwrap();
        deliver(&data).unwrap();
        println!(
            "HTTP 204 / {} / {} / {} / {}",
            data.kind, data.category, data.version, data.environment
        );
    }
}
