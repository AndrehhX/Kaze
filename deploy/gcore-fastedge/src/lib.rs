use anyhow::{anyhow, Result};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use fastedge::body::Body;
use fastedge::http::{header::HeaderName, HeaderMap, Method, Request, Response, StatusCode};
use fastedge::secret;
use fastedge::send_request;
use hmac::{Hmac, Mac};
use sha2::Sha256;
use std::time::{SystemTime, UNIX_EPOCH};
use url::Url;

type HmacSha256 = Hmac<Sha256>;
const MAX_REDIRECTS: usize = 3;
const MAX_SIGNATURE_TTL_SECONDS: u64 = 6 * 60 * 60;
const ALLOWLIST: &[&str] = &[
    "keeply.top",
    "ultracloud.cc",
    "megaplay.buzz",
    "miruro.tv",
    "miruro.to",
    "bunnycdn.com",
    "rabbitstream.net",
    "mcloud.to",
    "vizcloud.online",
    "rapid-cloud.co",
    "animeav1.com",
    "vidcache.net",
    "streamtape.com",
    "voe.sx",
    "tioanime.com",
    "vgfplay.com",
    "mixdrop.bz",
    "mixdroop.bz",
    "derricknationtop.com",
    "latanime.org",
    "monoschinos2.com",
    "monoschinos2.net",
    "monoschinos.st",
    "filemoon.in",
    "luluvdo.com",
    "doodstream.com",
    "streamhide.to",
    "broforgotsave.online",
    "nexabloom.top",
    "shiora.top",
    "wintergrove.space",
    "uwucdn.top",
    "kwik.cx",
    "roburnt10.store",
    "echovideo",
    "zilla-networks.com",
    "uns.bio",
    "animeflv.net",
    "playmudos.com",
    "ducvomes.com",
    "jkdesa.com",
    "jkanime.net",
    "ok.ru",
    "okcdn.ru",
    "odnoklassniki.ru",
    "mp4upload.com",
    "yourupload.com",
    "streamwish.to",
    "streamwish.com",
    "filemoon.sx",
    "filemoon.to",
    "mega.nz",
    "wyzie.io",
    "sub.wyzie.io",
    "subdl.com",
    "api.subdl.com",
    "dl.subdl.com",
    "anixo.buzz",
    "megavid.buzz",
    "megavid.se",
    "123movieshd.se",
    "cp.megavid.buzz",
    "cdn.megavid.buzz",
    "analytics.anixo.buzz",
    "strem.io",
    "subs5.strem.io",
    "opensubtitles-v3.strem.io",
    "v3-cinemeta.strem.io",
    "commondatastorage.googleapis.com",
    "test-streams.mux.dev",
    "aniflow.cc",
];

fn azure_host(host: &str) -> bool {
    [
        "azurewebsites.net",
        "azureedge.net",
        "azurefd.net",
        "azurestaticapps.net",
        "azurecontainerapps.io",
        "azure-api.net",
        "blob.core.windows.net",
        "cloudapp.azure.com",
        "trafficmanager.net",
    ]
    .iter()
    .any(|suffix| host == *suffix || host.ends_with(&format!(".{suffix}")))
}

fn allowed_url(value: &str) -> Result<Url> {
    let url = Url::parse(value)?;
    let host = url
        .host_str()
        .ok_or_else(|| anyhow!("URL sin host"))?
        .to_ascii_lowercase();
    if url.scheme() != "https"
        || azure_host(&host)
        || !ALLOWLIST
            .iter()
            .any(|domain| host == *domain || host.ends_with(&format!(".{domain}")))
    {
        return Err(anyhow!("host de origen no autorizado"));
    }
    Ok(url)
}

fn signature(secret: &str, host: &str, exp: &str) -> Result<String> {
    let mut mac = HmacSha256::new_from_slice(secret.as_bytes())?;
    mac.update(format!("{host}|{exp}").as_bytes());
    Ok(URL_SAFE_NO_PAD.encode(mac.finalize().into_bytes())[..32].to_owned())
}

fn url_host(url: &Url) -> String {
    let hostname = url.host_str().unwrap_or_default();
    match url.port() {
        Some(port) => format!("{hostname}:{port}"),
        None => hostname.to_owned(),
    }
}

fn verify(secret: &str, url: &Url, exp: &str, sig: &str) -> bool {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(u64::MAX);
    let expiry = exp.parse::<u64>().ok();
    let Some(expiry) = expiry else { return false };
    if expiry < now || expiry > now.saturating_add(MAX_SIGNATURE_TTL_SECONDS) {
        return false;
    }
    signature(secret, &url_host(url), exp)
        .map(|expected| expected.as_bytes() == sig.as_bytes())
        .unwrap_or(false)
}

fn response(status: StatusCode, body: impl Into<Body>) -> Result<Response<Body>> {
    Ok(Response::builder()
        .status(status)
        .header("Access-Control-Allow-Origin", "*")
        .header("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS")
        .header("Access-Control-Allow-Headers", "Range, Origin, Accept")
        .header(
            "Access-Control-Expose-Headers",
            "Content-Range, Accept-Ranges, Content-Length",
        )
        .body(body.into())?)
}

fn query(uri: &str, key: &str) -> Option<String> {
    Url::parse(&format!("https://local.invalid{uri}"))
        .ok()?
        .query_pairs()
        .find(|(k, _)| k == key)
        .map(|(_, v)| v.into_owned())
}

fn header(headers: &HeaderMap, name: &str) -> Option<String> {
    headers
        .get(name)
        .and_then(|value| value.to_str().ok())
        .map(str::to_owned)
}

fn build_upstream_request(
    method: Method,
    url: &Url,
    user_agent: &str,
    range: Option<&str>,
    referer: Option<&str>,
    origin: Option<&str>,
) -> Result<Request<Body>> {
    let mut builder = Request::builder()
        .method(method)
        .uri(url.as_str())
        .header("User-Agent", user_agent);
    if let Some(value) = range {
        builder = builder.header("Range", value);
    }
    if let Some(value) = referer {
        builder = builder.header("Referer", value);
    }
    if let Some(value) = origin {
        builder = builder.header("Origin", value);
    }
    Ok(builder.body(Body::empty())?)
}

fn proxy(req: Request<Body>) -> Result<Response<Body>> {
    let method = req.method().clone();
    if method != Method::GET && method != Method::HEAD {
        return response(StatusCode::METHOD_NOT_ALLOWED, Body::empty());
    }
    let uri = req.uri().to_string();
    let Some(raw_url) = query(&uri, "url") else {
        return response(StatusCode::BAD_REQUEST, "missing url");
    };
    let Some(exp) = query(&uri, "exp") else {
        return response(StatusCode::FORBIDDEN, "invalid signature");
    };
    let Some(sig) = query(&uri, "sig") else {
        return response(StatusCode::FORBIDDEN, "invalid signature");
    };
    let secret = secret::get("SEGMENT_SIGNING_KEY")?.unwrap_or_default();
    let mut target = match allowed_url(&raw_url) {
        Ok(url) => url,
        Err(_) => return response(StatusCode::FORBIDDEN, "origin not allowed"),
    };
    if secret.is_empty() || !verify(&secret, &target, &exp, &sig) {
        return response(StatusCode::FORBIDDEN, "invalid signature");
    }

    let referer = query(&uri, "referer").or_else(|| std::env::var("UPSTREAM_REFERER").ok());
    let origin = query(&uri, "origin").or_else(|| std::env::var("UPSTREAM_ORIGIN").ok());
    let user_agent = header(req.headers(), "user-agent")
        .or_else(|| std::env::var("UPSTREAM_USER_AGENT").ok())
        .unwrap_or_else(|| "Mozilla/5.0".into());
    let range = header(req.headers(), "range");

    let mut upstream = None;
    for hop in 0..=MAX_REDIRECTS {
        let outbound = build_upstream_request(
            method.clone(),
            &target,
            &user_agent,
            range.as_deref(),
            referer.as_deref(),
            origin.as_deref(),
        )?;
        let result = match send_request(outbound) {
            Ok(response) => response,
            Err(_) => return response(StatusCode::BAD_GATEWAY, "upstream request failed"),
        };
        if [301, 302, 303, 307, 308].contains(&result.status().as_u16()) {
            if hop == MAX_REDIRECTS {
                return response(StatusCode::BAD_GATEWAY, "too many redirects");
            }
            let Some(location) = result
                .headers()
                .get("location")
                .and_then(|v| v.to_str().ok())
            else {
                return response(StatusCode::BAD_GATEWAY, "redirect without location");
            };
            let next = match target
                .join(location)
                .and_then(|url| allowed_url(url.as_str()))
            {
                Ok(url) => url,
                Err(_) => return response(StatusCode::FORBIDDEN, "redirect host not allowed"),
            };
            target = next;
            continue;
        }
        upstream = Some(result);
        break;
    }
    let Some(upstream) = upstream else {
        return response(StatusCode::BAD_GATEWAY, "upstream unavailable");
    };
    let status = upstream.status();
    let copied_headers: Vec<_> = [
        "content-type",
        "content-length",
        "accept-ranges",
        "content-range",
    ]
    .iter()
    .filter_map(|name| {
        upstream
            .headers()
            .get(*name)
            .map(|value| ((*name).to_string(), value.clone()))
    })
    .collect();
    let body = upstream.into_body();
    let bytes = body.to_vec();
    let mut output = response(
        status,
        if method == Method::HEAD {
            Body::empty()
        } else {
            Body::from(bytes)
        },
    )?;
    for (name, value) in copied_headers {
        let header_name = HeaderName::from_bytes(name.as_bytes())?;
        output.headers_mut().insert(header_name, value);
    }
    Ok(output)
}

#[fastedge::http]
fn main(req: Request<Body>) -> Result<Response<Body>> {
    if req.method() == Method::OPTIONS {
        return response(StatusCode::NO_CONTENT, Body::empty());
    }
    if req.uri().path() == "/health" {
        return response(StatusCode::OK, "ok");
    }
    proxy(req)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allows_configured_media_hosts_and_rejects_unlisted_or_azure_hosts() {
        assert!(allowed_url("https://cdn.mp4upload.com/video.mp4").is_ok());
        assert!(allowed_url("https://example.invalid/video.mp4").is_err());
        assert!(allowed_url("https://app.azurewebsites.net/video.ts").is_err());
        assert!(allowed_url("http://cdn.mp4upload.com/video.mp4").is_err());
    }

    #[test]
    fn signature_matches_worker_host_exp_format() {
        let url = Url::parse("https://cdn.mp4upload.com/a.ts").unwrap();
        let exp = (SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_secs()
            + 60)
            .to_string();
        let sig = signature("secret", url.host_str().unwrap(), &exp).unwrap();
        assert!(verify("secret", &url, &exp, &sig));
        assert!(!verify("wrong", &url, &exp, &sig));
        let past = (SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_secs()
            - 1)
        .to_string();
        let expired_sig = signature("secret", url.host_str().unwrap(), &past).unwrap();
        assert!(!verify("secret", &url, &past, &expired_sig));
    }

    #[test]
    fn builds_origin_request_with_range_and_custom_headers() {
        let target = Url::parse("https://cdn.mp4upload.com/video.mp4").unwrap();
        let request = build_upstream_request(
            Method::GET,
            &target,
            "test-agent",
            Some("bytes=0-4095"),
            Some("https://player.example/"),
            Some("https://player.example"),
        )
        .unwrap();
        assert_eq!(request.headers().get("range").unwrap(), "bytes=0-4095");
        assert_eq!(
            request.headers().get("referer").unwrap(),
            "https://player.example/"
        );
        assert_eq!(
            request.headers().get("origin").unwrap(),
            "https://player.example"
        );
        assert_eq!(request.headers().get("user-agent").unwrap(), "test-agent");
    }
}
