//! API istemcisi (Postman gibi): HTTP isteklerini kullanıcı adına gönderir.
//!
//! - İstekler yalnızca Rust'tan (`ureq`): sayfanın CSP'si (`default-src 'self'`) değişmez, CORS yoktur.
//! - Kayıtlar `<app_data>/api/` altında (0600): `collections.json`, `environments.json`, `history.json`. Hiçbiri
//!   sunucumuza gitmez; istek yalnızca kullanıcının yazdığı adrese gider.
//! - Gizli ortam değişkenleri (`secret: true`) dosyaya yazılmaz: macOS Anahtar Zinciri / Windows Kimlik Bilgileri
//!   Yöneticisi. `{{değişken}}` yerine koyma burada yapılır; gizli değer sayfaya yalnızca "göster" denince gelir.
//! - **`redact()` istisnası:** yanıt gövdesi ve başlıkları olduğu gibi gösterilir. Kullanıcının kendi isteğinin
//!   yanıtıdır (ör. login yanıtındaki token'ı görmesi gerekir); maskelemek aracı işe yaramaz kılar.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};

const DIR: &str = "api";
const COLLECTIONS: &str = "collections.json";
const ENVIRONMENTS: &str = "environments.json";
const HISTORY: &str = "history.json";
/// Kayıt dosyası üst sınırı (bozuk/kaçak yazım diski doldurmasın)
const MAX_DOC: usize = 32 << 20;
/// Yanıt gövdesinin okunan kısmı; fazlası kesilir (`truncated`)
const MAX_BODY: u64 = 20 << 20;
const DEFAULT_TIMEOUT_MS: u64 = 30_000;
const SECRET_SERVICE: &str = "kaans-terminal.api";

// ---------- tipler (TS: web/src/lib/api/types.ts) ----------

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Kv {
    pub key: String,
    pub value: String,
    #[serde(default = "yes")]
    pub enabled: bool,
}

fn yes() -> bool {
    true
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Body {
    /// none | json | text | xml | html | javascript | urlencoded | form
    pub mode: String,
    pub raw: String,
    pub form: Vec<Kv>,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Auth {
    /// none | bearer | basic | apikey (inherit sayfada çözülür)
    #[serde(rename = "type")]
    pub kind: String,
    pub token: String,
    pub username: String,
    pub password: String,
    pub key: String,
    pub value: String,
    /// header | query
    pub place: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SendRequest {
    pub method: String,
    pub url: String,
    #[serde(default)]
    pub headers: Vec<Kv>,
    #[serde(default)]
    pub body: Body,
    #[serde(default)]
    pub auth: Auth,
    /// Seçili ortam (gizli değerler Anahtar Zinciri'nden)
    #[serde(default)]
    pub env_id: Option<String>,
    /// Koleksiyon değişkenleri (ortam bunları ezer)
    #[serde(default)]
    pub vars: Vec<Kv>,
    #[serde(default)]
    pub timeout_ms: Option<u64>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ApiResponse {
    pub status: u16,
    pub status_text: String,
    pub ms: u64,
    /// Gövdenin bayt sayısı (kesildiyse okunan kadar)
    pub size: u64,
    pub headers: Vec<(String, String)>,
    /// UTF-8 metin; ikili yanıtta boş
    pub body: String,
    pub binary: bool,
    pub truncated: bool,
    /// Yönlendirmelerden sonraki son adres
    pub url: String,
    pub content_type: String,
    /// Gönderilen istek (değişkenler yerine konmuş; gizli değerler `•••`)
    pub sent: SentInfo,
}

#[derive(Debug, Clone, Serialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct SentInfo {
    pub method: String,
    pub url: String,
    pub headers: Vec<(String, String)>,
    /// Değeri olmayan değişkenler (`{{x}}` olduğu gibi gitti)
    pub unresolved: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Environment {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub vars: Vec<EnvVar>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct EnvVar {
    pub id: String,
    pub key: String,
    /// Gizli değişkende: dosyada ve sayfaya giderken her zaman `None`. Sayfadan gelirken `None` = değişmedi,
    /// `Some(v)` = yeni değer (`Some("")` = sil).
    #[serde(default)]
    pub value: Option<String>,
    #[serde(default)]
    pub secret: bool,
    #[serde(default = "yes")]
    pub enabled: bool,
    /// Gizli değişkenin Anahtar Zinciri'nde değeri var mı (yalnızca sayfaya giderken)
    #[serde(default, skip_deserializing)]
    pub has_value: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiState {
    pub collections: Value,
    pub environments: Vec<Environment>,
    pub history: Value,
}

// ---------- gizli değerler ----------

pub trait Secrets: Send + Sync {
    fn get(&self, account: &str) -> Option<String>;
    fn set(&self, account: &str, value: &str) -> Result<(), String>;
    fn delete(&self, account: &str);
}

fn account(env_id: &str, var_id: &str) -> String {
    format!("{env_id}/{var_id}")
}

/// İşletim sisteminin parola deposu.
pub struct SystemSecrets;

#[cfg(target_os = "macos")]
impl Secrets for SystemSecrets {
    fn get(&self, account: &str) -> Option<String> {
        security_framework::passwords::get_generic_password(SECRET_SERVICE, account)
            .ok()
            .and_then(|b| String::from_utf8(b).ok())
    }
    fn set(&self, account: &str, value: &str) -> Result<(), String> {
        security_framework::passwords::set_generic_password(
            SECRET_SERVICE,
            account,
            value.as_bytes(),
        )
        .map_err(|e| format!("keychain: {e}"))
    }
    fn delete(&self, account: &str) {
        let _ = security_framework::passwords::delete_generic_password(SECRET_SERVICE, account);
    }
}

#[cfg(windows)]
impl Secrets for SystemSecrets {
    fn get(&self, account: &str) -> Option<String> {
        win_cred::read(&win_cred::target(account))
    }
    fn set(&self, account: &str, value: &str) -> Result<(), String> {
        win_cred::write(&win_cred::target(account), value)
    }
    fn delete(&self, account: &str) {
        win_cred::delete(&win_cred::target(account));
    }
}

#[cfg(not(any(target_os = "macos", windows)))]
impl Secrets for SystemSecrets {
    fn get(&self, _: &str) -> Option<String> {
        None
    }
    fn set(&self, _: &str, _: &str) -> Result<(), String> {
        Err("secret variables are not supported on this platform".into())
    }
    fn delete(&self, _: &str) {}
}

#[cfg(windows)]
mod win_cred {
    use windows_sys::Win32::Security::Credentials::{
        CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC, CREDENTIALW, CredDeleteW, CredFree,
        CredReadW, CredWriteW,
    };

    pub fn target(account: &str) -> String {
        format!("{}/{account}", super::SECRET_SERVICE)
    }

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    pub fn read(target: &str) -> Option<String> {
        let name = wide(target);
        let mut cred: *mut CREDENTIALW = std::ptr::null_mut();
        // SAFETY: name NUL ile biter; başarılıysa cred CredFree ile bırakılır.
        unsafe {
            if CredReadW(name.as_ptr(), CRED_TYPE_GENERIC, 0, &mut cred) == 0 || cred.is_null() {
                return None;
            }
            let c = &*cred;
            let bytes = std::slice::from_raw_parts(c.CredentialBlob, c.CredentialBlobSize as usize)
                .to_vec();
            CredFree(cred as *const _);
            String::from_utf8(bytes).ok()
        }
    }

    pub fn write(target: &str, value: &str) -> Result<(), String> {
        let mut name = wide(target);
        let mut blob = value.as_bytes().to_vec();
        let cred = CREDENTIALW {
            Type: CRED_TYPE_GENERIC,
            TargetName: name.as_mut_ptr(),
            CredentialBlobSize: blob.len() as u32,
            CredentialBlob: blob.as_mut_ptr(),
            Persist: CRED_PERSIST_LOCAL_MACHINE,
            ..Default::default()
        };
        // SAFETY: işaretçiler çağrı boyunca yaşayan yerel tamponlara bakar.
        if unsafe { CredWriteW(&cred, 0) } == 0 {
            return Err(format!(
                "credential manager: {}",
                std::io::Error::last_os_error()
            ));
        }
        Ok(())
    }

    pub fn delete(target: &str) {
        let name = wide(target);
        // SAFETY: name NUL ile biter.
        unsafe {
            CredDeleteW(name.as_ptr(), CRED_TYPE_GENERIC, 0);
        }
    }
}

// ---------- dosyalar ----------

fn dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join(DIR))
}

fn read_value(path: &Path, empty: Value) -> Value {
    std::fs::read(path)
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or(empty)
}

fn read_envs(path: &Path) -> Vec<Environment> {
    std::fs::read(path)
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default()
}

fn write_json<T: Serialize>(path: &Path, v: &T) -> Result<(), String> {
    let bytes = serde_json::to_vec(v).map_err(|e| e.to_string())?;
    if bytes.len() > MAX_DOC {
        return Err("too large to save".into());
    }
    crate::social::write_private(path, &bytes).map_err(|e| e.to_string())
}

/// Sayfaya giden ortamlar: gizli değerler yok, yalnızca `has_value`.
pub fn public_envs(envs: Vec<Environment>, secrets: &dyn Secrets) -> Vec<Environment> {
    envs.into_iter()
        .map(|mut e| {
            for v in &mut e.vars {
                if v.secret {
                    v.value = None;
                    v.has_value = secrets.get(&account(&e.id, &v.id)).is_some();
                }
            }
            e
        })
        .collect()
}

/// Sayfadan gelen ortamları saklar: gizli değerler depoya, dosyaya yalnızca adları. Silinen ya da artık gizli
/// olmayan değişkenlerin depo kayıtları silinir.
pub fn save_envs(
    path: &Path,
    incoming: Vec<Environment>,
    secrets: &dyn Secrets,
) -> Result<Vec<Environment>, String> {
    let old = read_envs(path);
    let mut keep = HashSet::new();
    let mut out = Vec::with_capacity(incoming.len());
    for mut e in incoming {
        if e.id.trim().is_empty() {
            return Err("environment without id".into());
        }
        for v in &mut e.vars {
            if v.id.trim().is_empty() {
                return Err("variable without id".into());
            }
            if v.secret {
                let acct = account(&e.id, &v.id);
                match v.value.take() {
                    Some(s) if s.is_empty() => secrets.delete(&acct),
                    Some(s) => {
                        secrets.set(&acct, &s)?;
                        keep.insert(acct);
                    }
                    None => {
                        keep.insert(acct);
                    }
                }
            } else if v.value.is_none() {
                v.value = Some(String::new());
            }
            v.has_value = false;
        }
        out.push(e);
    }
    for e in &old {
        for v in e.vars.iter().filter(|v| v.secret) {
            let acct = account(&e.id, &v.id);
            if !keep.contains(&acct) {
                secrets.delete(&acct);
            }
        }
    }
    write_json(path, &out)?;
    Ok(public_envs(out, secrets))
}

// ---------- değişkenler ----------

/// `{{ad}}` → değer. Değeri olmayanlar olduğu gibi kalır ve `missing`'e eklenir. Değer başka değişken içerebilir
/// (en fazla 4 tur). `$guid`, `$timestamp`, `$isoTimestamp`, `$randomInt` Postman'deki gibi.
pub fn resolve(text: &str, vars: &HashMap<String, String>, missing: &mut Vec<String>) -> String {
    let mut cur = text.to_string();
    for _ in 0..4 {
        if !cur.contains("{{") {
            break;
        }
        let mut out = String::with_capacity(cur.len());
        let mut rest = cur.as_str();
        let mut changed = false;
        while let Some(start) = rest.find("{{") {
            out.push_str(&rest[..start]);
            let after = &rest[start + 2..];
            let Some(end) = after.find("}}") else {
                out.push_str(&rest[start..]);
                rest = "";
                break;
            };
            let name = after[..end].trim();
            match vars.get(name).cloned().or_else(|| dynamic(name)) {
                Some(v) => {
                    out.push_str(&v);
                    changed = true;
                }
                None => {
                    if !name.is_empty() && !missing.iter().any(|m| m == name) {
                        missing.push(name.to_string());
                    }
                    out.push_str(&rest[start..start + 2 + end + 2]);
                }
            }
            rest = &after[end + 2..];
        }
        out.push_str(rest);
        cur = out;
        if !changed {
            break;
        }
    }
    cur
}

fn random_u64() -> u64 {
    use std::hash::{BuildHasher, Hasher};
    let mut h = std::collections::hash_map::RandomState::new().build_hasher();
    h.write_u128(
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0),
    );
    h.finish()
}

fn dynamic(name: &str) -> Option<String> {
    match name {
        "$guid" | "$randomUUID" => {
            let (a, b) = (random_u64(), random_u64());
            Some(format!(
                "{:08x}-{:04x}-4{:03x}-{:04x}-{:012x}",
                a >> 32,
                (a >> 16) & 0xffff,
                a & 0x0fff,
                0x8000 | (b >> 48 & 0x3fff),
                b & 0xffff_ffff_ffff
            ))
        }
        "$timestamp" => Some(chrono::Utc::now().timestamp().to_string()),
        "$isoTimestamp" => {
            Some(chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true))
        }
        "$randomInt" => Some((random_u64() % 1001).to_string()),
        _ => None,
    }
}

// ---------- istek kurma ----------

/// Gönderime hazır istek (test edilebilsin diye ağdan ayrı).
#[derive(Debug, PartialEq)]
pub struct Built {
    pub method: String,
    pub url: String,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
    /// Gönderilen başlıkların gösterimi (gizli değerler maskeli)
    pub shown_headers: Vec<(String, String)>,
    pub shown_url: String,
    pub unresolved: Vec<String>,
}

const B64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

pub fn base64(input: &[u8]) -> String {
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let n = (chunk[0] as u32) << 16
            | (*chunk.get(1).unwrap_or(&0) as u32) << 8
            | *chunk.get(2).unwrap_or(&0) as u32;
        for i in 0..4 {
            if i <= chunk.len() {
                out.push(B64[(n >> (18 - 6 * i) & 63) as usize] as char);
            } else {
                out.push('=');
            }
        }
    }
    out
}

/// application/x-www-form-urlencoded ve sorgu parçası için yüzde kodlama.
pub fn form_encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char)
            }
            b' ' => out.push('+'),
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

/// Adreste geçersiz karakterler (boşluk, ASCII dışı, `{}` `|` `"`…) yüzde kodlanır; var olan `%xx` korunur.
pub fn encode_loose(url: &str) -> String {
    let mut out = String::with_capacity(url.len());
    for b in url.bytes() {
        if b > 0x20
            && b < 0x7f
            && !matches!(
                b,
                b'"' | b'<' | b'>' | b'{' | b'}' | b'|' | b'\\' | b'^' | b'`'
            )
        {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

fn valid_method(m: &str) -> bool {
    !m.is_empty()
        && m.len() <= 32
        && m.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// Değişkenler: koleksiyon, üstüne ortam (gizliler depodan). Gizli değerler maskelenmek üzere ayrıca döner.
pub fn variables(
    req: &SendRequest,
    envs: &[Environment],
    secrets: &dyn Secrets,
) -> (HashMap<String, String>, Vec<String>) {
    let mut vars = HashMap::new();
    let mut hidden = Vec::new();
    for v in req
        .vars
        .iter()
        .filter(|v| v.enabled && !v.key.trim().is_empty())
    {
        vars.insert(v.key.trim().to_string(), v.value.clone());
    }
    if let Some(env) = req
        .env_id
        .as_deref()
        .and_then(|id| envs.iter().find(|e| e.id == id))
    {
        for v in env
            .vars
            .iter()
            .filter(|v| v.enabled && !v.key.trim().is_empty())
        {
            let value = if v.secret {
                match secrets.get(&account(&env.id, &v.id)) {
                    Some(s) => {
                        if !s.is_empty() {
                            hidden.push(s.clone());
                        }
                        s
                    }
                    None => continue,
                }
            } else {
                v.value.clone().unwrap_or_default()
            };
            vars.insert(v.key.trim().to_string(), value);
        }
    }
    (vars, hidden)
}

fn mask(s: &str, hidden: &[String]) -> String {
    let mut out = s.to_string();
    for h in hidden.iter().filter(|h| h.len() >= 3) {
        out = out.replace(h.as_str(), "•••");
    }
    out
}

pub fn build(
    req: &SendRequest,
    vars: &HashMap<String, String>,
    hidden: &[String],
) -> Result<Built, String> {
    let mut missing = Vec::new();
    let mut r = |s: &str| resolve(s, vars, &mut missing);

    let method = req.method.trim().to_ascii_uppercase();
    if !valid_method(&method) {
        return Err(format!("invalid method \"{}\"", req.method));
    }
    let mut url = r(req.url.trim());
    if url.is_empty() {
        return Err("enter a URL".into());
    }
    if !url.contains("://") {
        url = format!("http://{url}");
    }
    url = encode_loose(&url);
    let scheme = url.split("://").next().unwrap_or("").to_ascii_lowercase();
    if scheme != "http" && scheme != "https" {
        return Err(format!(
            "unsupported protocol \"{scheme}\" (http and https only)"
        ));
    }

    let mut headers: Vec<(String, String)> = Vec::new();
    for h in req
        .headers
        .iter()
        .filter(|h| h.enabled && !h.key.trim().is_empty())
    {
        headers.push((r(h.key.trim()), r(&h.value)));
    }
    let has =
        |hs: &[(String, String)], name: &str| hs.iter().any(|(k, _)| k.eq_ignore_ascii_case(name));

    // Yetkilendirme (kullanıcı aynı başlığı elle yazdıysa onunki kalır)
    let a = &req.auth;
    match a.kind.as_str() {
        "bearer" if !has(&headers, "authorization") => {
            let t = r(a.token.trim());
            if !t.is_empty() {
                headers.push(("Authorization".into(), format!("Bearer {t}")));
            }
        }
        "basic" if !has(&headers, "authorization") => {
            let cred = format!("{}:{}", r(&a.username), r(&a.password));
            headers.push((
                "Authorization".into(),
                format!("Basic {}", base64(cred.as_bytes())),
            ));
        }
        "apikey" => {
            let (k, v) = (r(a.key.trim()), r(&a.value));
            if !k.is_empty() {
                if a.place == "query" {
                    let sep = if url.contains('?') { '&' } else { '?' };
                    url = format!("{url}{sep}{}={}", form_encode(&k), form_encode(&v));
                } else if !has(&headers, &k) {
                    headers.push((k, v));
                }
            }
        }
        _ => {}
    }

    // Gövde
    let b = &req.body;
    let mut ctype: Option<String> = None;
    let body: Vec<u8> = match b.mode.as_str() {
        "json" => {
            ctype = Some("application/json".into());
            r(&b.raw).into_bytes()
        }
        "text" => {
            ctype = Some("text/plain".into());
            r(&b.raw).into_bytes()
        }
        "xml" => {
            ctype = Some("application/xml".into());
            r(&b.raw).into_bytes()
        }
        "html" => {
            ctype = Some("text/html".into());
            r(&b.raw).into_bytes()
        }
        "javascript" => {
            ctype = Some("application/javascript".into());
            r(&b.raw).into_bytes()
        }
        "urlencoded" => {
            ctype = Some("application/x-www-form-urlencoded".into());
            b.form
                .iter()
                .filter(|f| f.enabled && !f.key.is_empty())
                .map(|f| format!("{}={}", form_encode(&r(&f.key)), form_encode(&r(&f.value))))
                .collect::<Vec<_>>()
                .join("&")
                .into_bytes()
        }
        "form" => {
            let boundary = format!("----kaans{:016x}", random_u64());
            ctype = Some(format!("multipart/form-data; boundary={boundary}"));
            let mut out = Vec::new();
            for f in b.form.iter().filter(|f| f.enabled && !f.key.is_empty()) {
                let name = r(&f.key).replace('"', "%22").replace(['\r', '\n'], " ");
                out.extend_from_slice(
                    format!(
                        "--{boundary}\r\nContent-Disposition: form-data; name=\"{name}\"\r\n\r\n"
                    )
                    .as_bytes(),
                );
                out.extend_from_slice(r(&f.value).as_bytes());
                out.extend_from_slice(b"\r\n");
            }
            out.extend_from_slice(format!("--{boundary}--\r\n").as_bytes());
            out
        }
        _ => Vec::new(),
    };
    if let Some(ct) = ctype
        && !has(&headers, "content-type")
    {
        headers.push(("Content-Type".into(), ct));
    }

    let shown_headers = headers
        .iter()
        .map(|(k, v)| (k.clone(), mask(v, hidden)))
        .collect();
    Ok(Built {
        shown_url: mask(&url, hidden),
        method,
        url,
        headers,
        body,
        shown_headers,
        unresolved: missing,
    })
}

// ---------- gönderme ----------

fn friendly(e: &ureq::Error, url: &str) -> String {
    let host = url
        .split("://")
        .nth(1)
        .and_then(|r| r.split(['/', '?', '#']).next())
        .unwrap_or(url);
    match e {
        ureq::Error::HostNotFound => format!("could not resolve host {host}"),
        ureq::Error::Timeout(_) => "request timed out".into(),
        ureq::Error::ConnectionFailed => format!("could not connect to {host}"),
        ureq::Error::Io(io) if io.kind() == std::io::ErrorKind::ConnectionRefused => {
            format!("connection refused by {host} (is the server running?)")
        }
        ureq::Error::Io(io) if io.kind() == std::io::ErrorKind::TimedOut => {
            "request timed out".into()
        }
        ureq::Error::TooManyRedirects => "too many redirects".into(),
        ureq::Error::BadUri(m) => format!("invalid URL: {m}"),
        ureq::Error::Http(h) => format!("invalid request: {h}"),
        ureq::Error::Rustls(t) => format!("TLS error: {t}"),
        ureq::Error::Tls(t) => format!("TLS error: {t}"),
        other => other.to_string(),
    }
}

pub fn send(b: &Built, timeout_ms: u64) -> Result<ApiResponse, String> {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_millis(
            timeout_ms.clamp(1_000, 600_000),
        )))
        .http_status_as_error(false)
        .allow_non_standard_methods(true)
        .max_redirects(10)
        .user_agent(format!("kaans-terminal/{}", env!("CARGO_PKG_VERSION")))
        .build()
        .new_agent();
    let mut rb = ureq::http::Request::builder()
        .method(b.method.as_str())
        .uri(b.url.as_str());
    for (k, v) in &b.headers {
        let name = ureq::http::HeaderName::from_bytes(k.as_bytes())
            .map_err(|_| format!("invalid header name \"{k}\""))?;
        let value = ureq::http::HeaderValue::from_str(v)
            .map_err(|_| format!("invalid value for header \"{k}\""))?;
        rb = rb.header(name, value);
    }
    let started = Instant::now();
    let result = if b.body.is_empty() {
        rb.body(())
            .map_err(|e| format!("invalid request: {e}"))
            .and_then(|r| agent.run(r).map_err(|e| friendly(&e, &b.url)))
    } else {
        rb.body(b.body.clone())
            .map_err(|e| format!("invalid request: {e}"))
            .and_then(|r| agent.run(r).map_err(|e| friendly(&e, &b.url)))
    };
    let mut res = result?;
    let status = res.status();
    let final_url = ureq::ResponseExt::get_uri(&res).to_string();
    let headers: Vec<(String, String)> = res
        .headers()
        .iter()
        .map(|(k, v)| {
            (
                k.as_str().to_string(),
                String::from_utf8_lossy(v.as_bytes()).into_owned(),
            )
        })
        .collect();
    let content_type = res
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();
    let mut bytes = Vec::new();
    let read = res
        .body_mut()
        .with_config()
        .limit(u64::MAX)
        .reader()
        .take(MAX_BODY + 1)
        .read_to_end(&mut bytes);
    let ms = started.elapsed().as_millis() as u64;
    if let Err(e) = read
        && bytes.is_empty()
    {
        return Err(format!("could not read the response: {e}"));
    }
    let truncated = bytes.len() as u64 > MAX_BODY;
    bytes.truncate(MAX_BODY as usize);
    let (body, binary) = decode_body(&bytes, &content_type);
    Ok(ApiResponse {
        status: status.as_u16(),
        status_text: status.canonical_reason().unwrap_or("").to_string(),
        ms,
        size: bytes.len() as u64,
        headers,
        body,
        binary,
        truncated,
        url: final_url,
        content_type,
        sent: SentInfo {
            method: b.method.clone(),
            url: b.shown_url.clone(),
            headers: b.shown_headers.clone(),
            unresolved: b.unresolved.clone(),
        },
    })
}

/// Metin mi ikili mi: UTF-8 ve NUL yoksa metin; metin türündeki geçersiz UTF-8 kayıplı çevrilir.
pub fn decode_body(bytes: &[u8], content_type: &str) -> (String, bool) {
    let ct = content_type.to_ascii_lowercase();
    let texty = ct.starts_with("text/")
        || ct.contains("json")
        || ct.contains("xml")
        || ct.contains("javascript");
    match std::str::from_utf8(bytes) {
        Ok(s) if !s.contains('\0') => (s.to_string(), false),
        _ if texty => (String::from_utf8_lossy(bytes).into_owned(), false),
        _ => (String::new(), true),
    }
}

// ---------- komutlar ----------

#[tauri::command]
pub async fn api_load(app: AppHandle) -> Result<ApiState, String> {
    let d = dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || ApiState {
        collections: read_value(&d.join(COLLECTIONS), Value::Array(vec![])),
        environments: public_envs(read_envs(&d.join(ENVIRONMENTS)), &SystemSecrets),
        history: read_value(&d.join(HISTORY), Value::Array(vec![])),
    })
    .await
    .map_err(|e| e.to_string())
}

/// Koleksiyon ağacı ya da geçmiş (yapısı sayfanın; burada yalnızca saklanır).
#[tauri::command]
pub async fn api_save_doc(app: AppHandle, kind: String, doc: Value) -> Result<(), String> {
    let file = match kind.as_str() {
        "collections" => COLLECTIONS,
        "history" => HISTORY,
        _ => return Err("unknown document".into()),
    };
    if !doc.is_array() {
        return Err("expected a list".into());
    }
    let path = dir(&app)?.join(file);
    tauri::async_runtime::spawn_blocking(move || write_json(&path, &doc))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn api_save_envs(
    app: AppHandle,
    envs: Vec<Environment>,
) -> Result<Vec<Environment>, String> {
    let path = dir(&app)?.join(ENVIRONMENTS);
    tauri::async_runtime::spawn_blocking(move || save_envs(&path, envs, &SystemSecrets))
        .await
        .map_err(|e| e.to_string())?
}

/// Gizli değeri gösterir (göz düğmesi).
#[tauri::command]
pub async fn api_secret_get(env_id: String, var_id: String) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || SystemSecrets.get(&account(&env_id, &var_id)))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn api_send(app: AppHandle, req: SendRequest) -> Result<ApiResponse, String> {
    let path = dir(&app)?.join(ENVIRONMENTS);
    tauri::async_runtime::spawn_blocking(move || {
        let envs = read_envs(&path);
        let (vars, hidden) = variables(&req, &envs, &SystemSecrets);
        let built = build(&req, &vars, &hidden)?;
        send(&built, req.timeout_ms.unwrap_or(DEFAULT_TIMEOUT_MS))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    #[derive(Default)]
    struct Mem(Mutex<HashMap<String, String>>);
    impl Secrets for Mem {
        fn get(&self, a: &str) -> Option<String> {
            self.0.lock().unwrap().get(a).cloned()
        }
        fn set(&self, a: &str, v: &str) -> Result<(), String> {
            self.0.lock().unwrap().insert(a.into(), v.into());
            Ok(())
        }
        fn delete(&self, a: &str) {
            self.0.lock().unwrap().remove(a);
        }
    }

    fn kv(k: &str, v: &str) -> Kv {
        Kv {
            key: k.into(),
            value: v.into(),
            enabled: true,
        }
    }

    fn req(method: &str, url: &str) -> SendRequest {
        SendRequest {
            method: method.into(),
            url: url.into(),
            headers: vec![],
            body: Body::default(),
            auth: Auth::default(),
            env_id: None,
            vars: vec![],
            timeout_ms: None,
        }
    }

    #[test]
    fn resolves_variables_nested_and_missing() {
        let vars: HashMap<String, String> = [
            ("host".into(), "api.test".into()),
            ("base".into(), "https://{{host}}/v1".into()),
        ]
        .into();
        let mut missing = vec![];
        assert_eq!(
            resolve("{{base}}/users/{{ id }}?q={{nope}}", &vars, &mut missing),
            "https://api.test/v1/users/{{ id }}?q={{nope}}"
        );
        assert_eq!(missing, vec!["id".to_string(), "nope".to_string()]);
        let mut m = vec![];
        assert_eq!(resolve("a {{ b", &vars, &mut m), "a {{ b");
        let guid = resolve("{{$guid}}", &vars, &mut m);
        assert_eq!(guid.len(), 36);
        assert_eq!(&guid[14..15], "4");
        assert!(m.is_empty());
    }

    #[test]
    fn base64_matches_rfc4648() {
        for (i, o) in [
            ("", ""),
            ("f", "Zg=="),
            ("fo", "Zm8="),
            ("foo", "Zm9v"),
            ("foob", "Zm9vYg=="),
            ("foobar", "Zm9vYmFy"),
        ] {
            assert_eq!(base64(i.as_bytes()), o);
        }
    }

    #[test]
    fn builds_auth_body_and_masks_secrets() {
        let mut r = req("post", "{{base}}/login");
        r.auth = Auth {
            kind: "bearer".into(),
            token: "{{token}}".into(),
            ..Default::default()
        };
        r.body = Body {
            mode: "json".into(),
            raw: "{\"u\":\"{{user}}\"}".into(),
            form: vec![],
        };
        r.headers = vec![
            kv("X-Trace", "1"),
            Kv {
                key: "X-Off".into(),
                value: "x".into(),
                enabled: false,
            },
        ];
        let vars: HashMap<String, String> = [
            ("base".into(), "api.test".into()),
            ("token".into(), "s3cr3t-token".into()),
            ("user".into(), "kaan".into()),
        ]
        .into();
        let b = build(&r, &vars, &["s3cr3t-token".into()]).unwrap();
        assert_eq!(b.method, "POST");
        assert_eq!(b.url, "http://api.test/login");
        assert_eq!(b.body, b"{\"u\":\"kaan\"}");
        assert!(
            b.headers
                .contains(&("Authorization".into(), "Bearer s3cr3t-token".into()))
        );
        assert!(
            b.headers
                .contains(&("Content-Type".into(), "application/json".into()))
        );
        assert!(!b.headers.iter().any(|(k, _)| k == "X-Off"));
        assert!(
            b.shown_headers
                .contains(&("Authorization".into(), "Bearer •••".into()))
        );

        // Elle yazılan başlık kazanır
        r.headers.push(kv("authorization", "Custom x"));
        r.headers
            .push(kv("content-type", "application/vnd.api+json"));
        let b = build(&r, &vars, &[]).unwrap();
        assert_eq!(
            b.headers
                .iter()
                .filter(|(k, _)| k.eq_ignore_ascii_case("authorization"))
                .count(),
            1
        );
        assert_eq!(
            b.headers
                .iter()
                .filter(|(k, _)| k.eq_ignore_ascii_case("content-type"))
                .count(),
            1
        );
    }

    #[test]
    fn builds_basic_apikey_and_forms() {
        let mut r = req("GET", "https://x.test/a?b=1");
        r.auth = Auth {
            kind: "basic".into(),
            username: "u".into(),
            password: "p".into(),
            ..Default::default()
        };
        let b = build(&r, &HashMap::new(), &[]).unwrap();
        assert!(
            b.headers
                .contains(&("Authorization".into(), "Basic dTpw".into()))
        );

        r.auth = Auth {
            kind: "apikey".into(),
            key: "api key".into(),
            value: "v&1".into(),
            place: "query".into(),
            ..Default::default()
        };
        assert_eq!(
            build(&r, &HashMap::new(), &[]).unwrap().url,
            "https://x.test/a?b=1&api+key=v%261"
        );

        r.auth = Auth::default();
        r.body = Body {
            mode: "urlencoded".into(),
            raw: String::new(),
            form: vec![kv("a b", "c=d"), kv("e", "ü")],
        };
        assert_eq!(
            build(&r, &HashMap::new(), &[]).unwrap().body,
            b"a+b=c%3Dd&e=%C3%BC"
        );

        r.body = Body {
            mode: "form".into(),
            raw: String::new(),
            form: vec![kv("name", "kaan")],
        };
        let b = build(&r, &HashMap::new(), &[]).unwrap();
        let ct = &b
            .headers
            .iter()
            .find(|(k, _)| k == "Content-Type")
            .unwrap()
            .1;
        let boundary = ct.split("boundary=").nth(1).unwrap();
        let text = String::from_utf8(b.body).unwrap();
        assert!(text.starts_with(&format!(
            "--{boundary}\r\nContent-Disposition: form-data; name=\"name\"\r\n\r\nkaan\r\n"
        )));
        assert!(text.ends_with(&format!("--{boundary}--\r\n")));
    }

    #[test]
    fn encodes_loose_urls() {
        assert_eq!(
            encode_loose("http://x.test/a b?q=çay&v=%20"),
            "http://x.test/a%20b?q=%C3%A7ay&v=%20"
        );
        assert_eq!(
            encode_loose("http://x.test/{{x}}"),
            "http://x.test/%7B%7Bx%7D%7D"
        );
    }

    #[test]
    fn rejects_bad_input() {
        assert!(build(&req("GE T", "x.test"), &HashMap::new(), &[]).is_err());
        assert!(build(&req("GET", "  "), &HashMap::new(), &[]).is_err());
        assert!(build(&req("GET", "file:///etc/passwd"), &HashMap::new(), &[]).is_err());
        assert!(build(&req("PROPFIND", "x.test"), &HashMap::new(), &[]).is_ok());
    }

    #[test]
    fn secrets_never_reach_the_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("environments.json");
        let mem = Mem::default();
        let env = |vars: Vec<EnvVar>| {
            vec![Environment {
                id: "e1".into(),
                name: "dev".into(),
                vars,
            }]
        };
        let var = |id: &str, key: &str, value: Option<&str>, secret: bool| EnvVar {
            id: id.into(),
            key: key.into(),
            value: value.map(String::from),
            secret,
            enabled: true,
            has_value: false,
        };

        let out = save_envs(
            &path,
            env(vec![
                var("v1", "base", Some("api.test"), false),
                var("v2", "token", Some("tok-123"), true),
            ]),
            &mem,
        )
        .unwrap();
        let file = std::fs::read_to_string(&path).unwrap();
        assert!(!file.contains("tok-123"));
        assert!(file.contains("api.test"));
        assert_eq!(mem.get("e1/v2").as_deref(), Some("tok-123"));
        assert_eq!(out[0].vars[1].value, None);
        assert!(out[0].vars[1].has_value);

        // None = değişmedi
        save_envs(&path, env(vec![var("v2", "token", None, true)]), &mem).unwrap();
        assert_eq!(mem.get("e1/v2").as_deref(), Some("tok-123"));

        // Gönderimde depodaki değer kullanılır ve maskelenir
        let envs = read_envs(&path);
        let mut r = req("GET", "x.test/{{token}}");
        r.env_id = Some("e1".into());
        r.vars = vec![kv("token", "from-collection")];
        let (vars, hidden) = variables(&r, &envs, &mem);
        let b = build(&r, &vars, &hidden).unwrap();
        assert_eq!(b.url, "http://x.test/tok-123");
        assert_eq!(b.shown_url, "http://x.test/•••");

        // Gizli değişken silinince depodan da silinir
        save_envs(&path, env(vec![]), &mem).unwrap();
        assert_eq!(mem.get("e1/v2"), None);
    }

    #[test]
    fn decodes_text_and_binary() {
        assert_eq!(
            decode_body(b"{\"a\":1}", "application/json"),
            ("{\"a\":1}".into(), false)
        );
        assert_eq!(
            decode_body(&[0x89, b'P', b'N', b'G', 0], "image/png"),
            (String::new(), true)
        );
        assert!(!decode_body(&[b'a', 0xff], "text/plain").1);
    }

    /// Yerel bir HTTP sunucusuna gerçek istek (ağ dışına çıkmaz).
    #[test]
    fn real_round_trip_on_localhost() {
        use std::io::Write;
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = std::thread::spawn(move || {
            let (mut s, _) = listener.accept().unwrap();
            let mut buf = vec![0u8; 8192];
            let mut got = Vec::new();
            loop {
                let n = s.read(&mut buf).unwrap();
                got.extend_from_slice(&buf[..n]);
                let text = String::from_utf8_lossy(&got);
                if let Some(h) = text.find("\r\n\r\n") {
                    let len = text
                        .lines()
                        .find_map(|l| {
                            l.to_ascii_lowercase()
                                .strip_prefix("content-length:")
                                .map(|v| v.trim().parse::<usize>().unwrap())
                        })
                        .unwrap_or(0);
                    if got.len() >= h + 4 + len {
                        break;
                    }
                }
                if n == 0 {
                    break;
                }
            }
            let body = "{\"ok\":true}";
            write!(s, "HTTP/1.1 201 Created\r\nContent-Type: application/json\r\nX-Test: yes\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).unwrap();
            String::from_utf8(got).unwrap()
        });
        let mut r = req("PUT", &format!("127.0.0.1:{port}/items/1"));
        r.body = Body {
            mode: "json".into(),
            raw: "{\"n\":1}".into(),
            form: vec![],
        };
        let b = build(&r, &HashMap::new(), &[]).unwrap();
        let res = send(&b, 5_000).unwrap();
        let seen = server.join().unwrap();
        assert!(seen.starts_with("PUT /items/1 HTTP/1.1\r\n"));
        assert!(seen.ends_with("{\"n\":1}"));
        assert_eq!(res.status, 201);
        assert_eq!(res.status_text, "Created");
        assert_eq!(res.body, "{\"ok\":true}");
        assert_eq!(res.size, 11);
        assert!(res.headers.iter().any(|(k, v)| k == "x-test" && v == "yes"));
        assert!(!res.binary);
    }

    #[test]
    fn friendly_errors() {
        let refused = {
            let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            let port = l.local_addr().unwrap().port();
            drop(l);
            port
        };
        let b = build(
            &req("GET", &format!("127.0.0.1:{refused}/")),
            &HashMap::new(),
            &[],
        )
        .unwrap();
        let e = send(&b, 3_000).unwrap_err();
        assert!(
            e.contains("refused") || e.contains("could not connect"),
            "{e}"
        );
    }
}
