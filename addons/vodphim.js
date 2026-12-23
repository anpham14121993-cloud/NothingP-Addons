/**
 * Nothing-P • VodPhim — Online Local Stremio Addon for Aio-Stream
 *
 * Runs directly on the user's device inside QuickJS + OkHttp + LocalProxyHttpServer:
 *  - Public JSON API from https://vodphim.com (Open API: https://api.xink.pro/api/content, ES2020)
 *  - Catalogs: Mới cập nhật (with search), Phim 4K, Phim lẻ, Phim bộ, Phim chiếu rạp, Đang chiếu
 *  - Supports native vodphim:<slug>[:season:episode] IDs and cross-addon tmdb: / imdb: / tt IDs
 *    with strict Identity Hard-Gate (tmdb_id or normalized title/origin_name + year + type/season)
 *  - Streams are resolved by cross-referencing the same title/episode on onflix.lat (same catalog):
 *      • PA = direct HLS (CORS *, plain TS segments)
 *      • NC = NguonC embed (POST bootstrap -> preissued HLS playlist; Cloudflare WAF requires HTTP/2,
 *        PNG-disguised MPEG-TS segments, Referer = embed origin) -> played through Local Proxy
 *      • SN = playembed.vip (Cloudflare Turnstile) -> skipped
 *  - Emits behaviorHints.localProxy (hls-rewrite) with the exact Referer/Origin/User-Agent headers;
 *    autoUnwrapTs: true for PNG-disguised MPEG-TS segments
 */

const SITE = "https://vodphim.com";
const API = "https://api.xink.pro/api/content";
const ONFLIX = "https://onflix.lat";
const EXTRAS = "https://gota.edgecontent.site/public/";
const DEFAULT_TMDB_BASE = "https://api.themoviedb.org/3";
const CINEMETA_BASE = "https://v3-cinemeta.strem.io";
const UA =
  "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
const UA_MOBILE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";

const ADDON_ID = "community.vodphim.local";
const ADDON_VERSION = "1.0.1";
const ID_PREFIX = "vodphim:";
const DEFAULT_LOGO = SITE + "/favicon.ico";
const STREAM_BUDGET_MS = 20000;
const MAX_NC_BOOTSTRAPS = 6;

const manifest = {
  id: ADDON_ID,
  version: ADDON_VERSION,
  name: "Nothing-P • VodPhim",
  description:
    "Kho phim VodPhim.com — phim lẻ, phim bộ, phim 4K, chiếu rạp, Vietsub / Thuyết Minh (tìm kiếm, tự khớp TMDB/IMDb, đối chiếu nguồn HLS trực tiếp PA/NC + phụ đề, chạy trên máy qua Local Proxy)",
  logo: DEFAULT_LOGO,
  idPrefixes: ["vodphim", "tmdb", "imdb", "tt"],
  types: ["movie", "series"],
  resources: [
    "catalog",
    { name: "meta", types: ["movie", "series"], idPrefixes: ["vodphim"] },
    {
      name: "stream",
      types: ["movie", "series"],
      idPrefixes: ["vodphim", "tmdb", "imdb", "tt"],
    },
  ],
  catalogs: [
    {
      type: "movie",
      id: "vodphim_new",
      name: "VodPhim • Mới cập nhật",
      extra: [
        { name: "search", isRequired: false },
        { name: "skip", isRequired: false },
      ],
    },
    {
      type: "series",
      id: "vodphim_new",
      name: "VodPhim • Mới cập nhật",
      extra: [
        { name: "search", isRequired: false },
        { name: "skip", isRequired: false },
      ],
    },
    {
      type: "movie",
      id: "vodphim_4k",
      name: "VodPhim • Phim 4K",
      extra: [{ name: "skip", isRequired: false }],
    },
    {
      type: "series",
      id: "vodphim_4k",
      name: "VodPhim • Phim Bộ 4K",
      extra: [{ name: "skip", isRequired: false }],
    },
    {
      type: "movie",
      id: "vodphim_single",
      name: "VodPhim • Phim lẻ",
      extra: [{ name: "skip", isRequired: false }],
    },
    {
      type: "series",
      id: "vodphim_tv",
      name: "VodPhim • Phim bộ",
      extra: [{ name: "skip", isRequired: false }],
    },
    {
      type: "movie",
      id: "vodphim_theater",
      name: "VodPhim • Phim chiếu rạp",
      extra: [{ name: "skip", isRequired: false }],
    },
    {
      type: "movie",
      id: "vodphim_ongoing",
      name: "VodPhim • Đang chiếu",
      extra: [{ name: "skip", isRequired: false }],
    },
    {
      type: "series",
      id: "vodphim_ongoing",
      name: "VodPhim • Đang chiếu",
      extra: [{ name: "skip", isRequired: false }],
    },
  ],
};

// ============================================================
// Pure-JS HTTP & Text Helpers (ES2020 / QuickJS Compliant)
// ============================================================

async function fetchJson(url, headers) {
  try {
    const res = await fetch(url, {
      headers:
        headers || {
          "User-Agent": UA,
          Accept: "application/json,*/*;q=0.8",
        },
    });
    if (!res || !res.ok) return null;
    return await res.json();
  } catch (_) {
    return null;
  }
}

async function apiGet(path) {
  try {
    const res = await fetch(API + path, {
      headers: {
        "User-Agent": UA,
        Accept: "application/json",
        Referer: SITE + "/",
        Origin: SITE,
      },
    });
    if (!res || !res.ok) return null;
    const data = await res.json();
    if (!data || data.status === false) return null;
    return data;
  } catch (_) {
    return null;
  }
}

function stripHtml(s) {
  if (!s) return "";
  return String(s)
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function safeIsoYear(year) {
  const s = String(year || "").trim();
  if (!/^(19|20)\d{2}$/.test(s)) return undefined;
  try {
    const d = new Date(s + "-01-01T00:00:00Z");
    if (isNaN(d.getTime())) return undefined;
    return d.toISOString();
  } catch (_) {
    return undefined;
  }
}

const VI_ASCII_MAP = {
  à: "a", á: "a", ạ: "a", ả: "a", ã: "a",
  â: "a", ầ: "a", ấ: "a", ậ: "a", ẩ: "a", ẫ: "a",
  ă: "a", ằ: "a", ắ: "a", ặ: "a", ẳ: "a", ẵ: "a",
  è: "e", é: "e", ẹ: "e", ẻ: "e", ẽ: "e",
  ê: "e", ề: "e", ế: "e", ệ: "e", ể: "e", ễ: "e",
  ì: "i", í: "i", ị: "i", ỉ: "i", ĩ: "i",
  ò: "o", ó: "o", ọ: "o", ỏ: "o", õ: "o",
  ô: "o", ồ: "o", ố: "o", ộ: "o", ổ: "o", ỗ: "o",
  ơ: "o", ờ: "o", ớ: "o", ợ: "o", ở: "o", ỡ: "o",
  ù: "u", ú: "u", ụ: "u", ủ: "u", ũ: "u",
  ư: "u", ừ: "u", ứ: "u", ự: "u", ử: "u", ữ: "u",
  ỳ: "y", ý: "y", ỵ: "y", ỷ: "y", ỹ: "y",
  đ: "d",
};

function foldVietnamese(str) {
  let s = String(str || "").toLowerCase();
  try {
    s = s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  } catch (_) {}
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const ch = s.charAt(i);
    out += Object.prototype.hasOwnProperty.call(VI_ASCII_MAP, ch)
      ? VI_ASCII_MAP[ch]
      : ch;
  }
  return out;
}

function normText(s) {
  return foldVietnamese(s)
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function audioType(serverName) {
  const t = normText(serverName);
  if (t.indexOf("thuyet minh") !== -1) return "thuyet_minh";
  if (t.indexOf("long tieng") !== -1) return "long_tieng";
  return "vietsub";
}

function audioLabel(serverName, altType) {
  const t = normText(serverName) + " " + normText(altType || "");
  if (t.indexOf("thuyet minh") !== -1) return "Thuyết Minh";
  if (t.indexOf("long tieng") !== -1) return "Lồng Tiếng";
  return "Vietsub";
}

function parseEpNumber(ep) {
  const raw = String((ep && (ep.name || ep.slug || ep.filename)) || "").trim();
  const m = raw.match(/(\d+)/);
  return m ? Number(m[1]) : 1;
}

function epSeason(m) {
  const s = Number(m && m.season);
  return isFinite(s) && s > 0 ? s : 1;
}

function isSeries(m, episodes) {
  const t = String((m && m.type) || "").toLowerCase();
  if (t === "tv" || t === "series" || t === "hoathinh") return true;
  if (t === "movie" || t === "single") return false;
  let maxEp = 1;
  const list = Array.isArray(episodes) ? episodes : [];
  for (let i = 0; i < list.length; i++) {
    const srv = list[i];
    const eps = Array.isArray(srv && srv.server_data) ? srv.server_data : [];
    for (let j = 0; j < eps.length; j++) {
      const n = parseEpNumber(eps[j]);
      if (n > maxEp) maxEp = n;
    }
  }
  return maxEp > 1;
}

function collectEpisodes(data) {
  const seen = {};
  const list = [];
  let maxEp = 1;
  const servers = Array.isArray(data && data.episodes) ? data.episodes : [];
  for (let i = 0; i < servers.length; i++) {
    const srv = servers[i];
    const eps = Array.isArray(srv && srv.server_data) ? srv.server_data : [];
    for (let j = 0; j < eps.length; j++) {
      const ep = eps[j];
      if (!ep) continue;
      const n = parseEpNumber(ep);
      if (n > maxEp) maxEp = n;
      if (!Object.prototype.hasOwnProperty.call(seen, n)) {
        seen[n] = true;
        list.push({
          episode: n,
          title: String(ep.filename || ep.name || "").trim(),
        });
      }
    }
  }
  list.sort(function (a, b) {
    return a.episode - b.episode;
  });
  return { list: list, maxEp: maxEp };
}

function baseItemId(slug) {
  return ID_PREFIX + slug;
}

function videoId(slug, season, episode) {
  return ID_PREFIX + slug + ":" + season + ":" + episode;
}

function namesOf(list) {
  const out = [];
  if (!Array.isArray(list)) return out;
  for (let i = 0; i < list.length; i++) {
    const it = list[i];
    if (!it) continue;
    const name = typeof it === "string" ? it : it.name || it.slug || "";
    if (name) out.push(String(name));
  }
  return out;
}

function catalogItem(m, type) {
  const poster = m.poster_url || m.thumb_url || DEFAULT_LOGO;
  const desc = stripHtml(m.content || "");
  const genres = namesOf(m.category);
  const meta = {
    id: baseItemId(m.slug),
    type: type,
    name: m.name || m.origin_name || m.slug,
    poster: poster,
    posterShape: "poster",
    background: m.thumb_url || poster,
  };
  if (desc) meta.description = desc.slice(0, 600);
  if (m.year) meta.releaseInfo = String(m.year);
  if (m.tmdb && m.tmdb.vote_average) {
    meta.imdbRating = String(m.tmdb.vote_average);
  }
  if (genres.length > 0) meta.genres = genres;
  return meta;
}

function itemMatchesType(m, type) {
  const t = String((m && m.type) || "").toLowerCase();
  if (type === "series") return t === "tv" || t === "series" || t === "hoathinh";
  return t !== "tv" && t !== "series" && t !== "hoathinh";
}

// ============================================================
// Onflix (same content catalog) — fallback playable sources
// ============================================================

function decodeFlight(html) {
  const re = /self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g;
  let m;
  let out = "";
  while ((m = re.exec(html))) {
    try {
      out += JSON.parse(m[1]);
    } catch (_) {}
  }
  return out;
}

function matchBrace(s, start) {
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let j = start; j < s.length; j++) {
    const ch = s.charAt(j);
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === '"') inStr = false;
    } else {
      if (ch === '"') inStr = true;
      else if (ch === "{") depth++;
      else if (ch === "}") {
        depth--;
        if (depth === 0) return j;
      }
    }
  }
  return -1;
}

function matchBracket(s, start) {
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let j = start; j < s.length; j++) {
    const ch = s.charAt(j);
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === '"') inStr = false;
    } else {
      if (ch === '"') inStr = true;
      else if (ch === "[") depth++;
      else if (ch === "]") {
        depth--;
        if (depth === 0) return j;
      }
    }
  }
  return -1;
}

function extractOnflixMovie(fl, slug) {
  let from = 0;
  while (true) {
    const idx = fl.indexOf('"original_title"', from);
    if (idx === -1) break;
    from = idx + 1;
    const starts = [];
    let p = fl.lastIndexOf("{", idx);
    while (p >= 0 && starts.length < 60) {
      starts.push(p);
      p = fl.lastIndexOf("{", p - 1);
    }
    for (let i = 0; i < starts.length; i++) {
      const st = starts[i];
      const en = matchBrace(fl, st);
      if (en < idx) continue;
      try {
        const o = JSON.parse(fl.slice(st, en + 1));
        if (o && o.title && o.year && o.original_title) {
          if (!slug || !o.slug || o.slug === slug) return o;
        }
      } catch (_) {}
    }
  }
  return null;
}

function extractEpisodesFromFlight(fl) {
  const key = '"episodes":[';
  let idx = -1;
  while ((idx = fl.indexOf(key, idx + 1)) !== -1) {
    const start = idx + key.length - 1;
    const end = matchBracket(fl, start);
    if (end < 0) continue;
    try {
      const arr = JSON.parse(fl.slice(start, end + 1));
      if (
        Array.isArray(arr) &&
        arr.length &&
        arr.some(function (e) {
          return e && (e.link_embed || e.link_m3u8) && (e.server_name || e.name);
        })
      ) {
        return arr;
      }
    } catch (_) {}
  }
  return [];
}

function identityMatches(vpMovie, ofMovie) {
  if (!ofMovie) return false;
  const vpYear = Number(vpMovie.year) || 0;
  const ofYear = Number(ofMovie.year) || 0;
  if (vpYear && ofYear && vpYear !== ofYear) return false;
  const vNames = [vpMovie.name, vpMovie.origin_name]
    .map(normText)
    .filter(Boolean);
  const oNames = [ofMovie.title, ofMovie.original_title]
    .map(normText)
    .filter(Boolean);
  if (!vNames.length || !oNames.length) return true;
  for (let i = 0; i < vNames.length; i++) {
    for (let j = 0; j < oNames.length; j++) {
      const a = vNames[i];
      const b = oNames[j];
      if (a === b || a.indexOf(b) !== -1 || b.indexOf(a) !== -1) return true;
    }
  }
  return false;
}

async function getOnflix(slug) {
  const url = ONFLIX + "/phim/" + encodeURIComponent(slug);
  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent": UA,
        Accept: "text/html,application/xhtml+xml,*/*;q=0.8",
      },
    });
    if (!res || !res.ok) return { movie: null, episodes: [] };
    const html = await res.text();
    const fl = decodeFlight(html);
    return {
      movie: extractOnflixMovie(fl, slug),
      episodes: extractEpisodesFromFlight(fl),
    };
  } catch (_) {
    return { movie: null, episodes: [] };
  }
}

// ============================================================
// Subtitles (VTT, CORS *)
// ============================================================

function langCode(s) {
  const t = normText(s);
  if (t.indexOf("viet") !== -1) return "vie";
  if (t.indexOf("anh") !== -1 || t.indexOf("eng") !== -1) return "eng";
  if (t.indexOf("trung") !== -1 || t.indexOf("china") !== -1 || t.indexOf("zho") !== -1)
    return "zho";
  if (t.indexOf("han") !== -1 || t.indexOf("kor") !== -1) return "kor";
  if (t.indexOf("nhat") !== -1 || t.indexOf("jap") !== -1) return "jpn";
  return "und";
}

async function getSubtitles(episodeId) {
  if (!episodeId) return [];
  try {
    const res = await fetch(
      EXTRAS + encodeURIComponent(episodeId) + "/extras",
      {
        headers: { "User-Agent": UA, Accept: "application/json" },
      }
    );
    if (!res || !res.ok) return [];
    const j = await res.json();
    const list = Array.isArray(j && j.subtitles) ? j.subtitles : [];
    const seen = {};
    const subs = [];
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      if (!s || !s.url || seen[s.url]) continue;
      seen[s.url] = true;
      subs.push({
        id: "vp-" + episodeId + "-" + i,
        url: s.url,
        lang: langCode((s.slug || "") + " " + (s.name || "")),
      });
    }
    return subs;
  } catch (_) {
    return [];
  }
}

// ============================================================
// NC (NguonC / streamc.xyz) — bootstrap + direct HLS URL
// ============================================================

function originOfUrl(url) {
  const m = String(url || "").match(/^(https?:\/\/[^\/?#]+)/i);
  return m ? m[1] : "";
}

function decodeNcPlaylistParam(url) {
  const raw = String(url || "");
  if (!/ss\.onflixstream\.site/i.test(raw)) return "";
  const m = raw.match(/[?&]url=([^&#]+)/);
  if (!m) return "";
  try {
    const b64 = decodeURIComponent(m[1]).replace(/-/g, "+").replace(/_/g, "/");
    const pad = b64.length % 4;
    const padded = pad ? b64 + "====".slice(pad) : b64;
    const s = atob(padded);
    return /^https?:\/\//i.test(s) ? s : "";
  } catch (_) {
    return "";
  }
}

async function ncBootstrap(embedUrl) {
  const origin = originOfUrl(embedUrl);
  if (!/^https:/i.test(embedUrl) || !origin) throw new Error("bad embed");
  const body = {
    action: "bootstrap",
    referrer: "https://onflix.lat/",
    frame_origins: ["https://onflix.lat"],
    request_grant: true,
    playlist_format: "hls",
    pretty_url: true,
    path_chunks: true,
    bootstrap_format: "json",
  };
  const res = await fetch(embedUrl, {
    method: "POST",
    headers: {
      "User-Agent": UA_MOBILE,
      Accept: "*/*",
      "Content-Type": "application/json",
      Origin: origin,
      Referer: embedUrl,
      "Sec-Fetch-Dest": "empty",
      "Sec-Fetch-Mode": "cors",
      "Sec-Fetch-Site": "same-origin",
    },
    body: JSON.stringify(body),
  });
  if (!res || !res.ok) throw new Error("bootstrap HTTP " + (res ? res.status : 0));
  const j = await res.json();
  if (!j || j.turnstileEnabled) throw new Error("turnstile");
  const playlist = j.preissued && j.preissued.playlist;
  if (!playlist || !/^https:\/\//i.test(playlist)) throw new Error("no playlist");
  return { playlist: playlist, referer: origin + "/", embedUrl: embedUrl };
}

async function probeM3u8(url) {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": UA, Accept: "*/*", Referer: ONFLIX + "/" },
    });
    if (!res || !res.ok) return false;
    const ct =
      res.headers && res.headers.get
        ? String(res.headers.get("content-type") || "")
        : "";
    const txt = await res.text();
    return /mpegurl/i.test(ct) || String(txt || "").trim().indexOf("#EXTM3U") === 0;
  } catch (_) {
    return false;
  }
}

// ============================================================
// TMDB / IMDb / Cinemeta Resolution & Identity Hard-Gate
// ============================================================

function getTmdbBase(env) {
  return String((env && env.tmdbBaseUrl) || DEFAULT_TMDB_BASE).replace(/\/+$/, "");
}

function getTmdbKeys(env) {
  const keys = [];
  if (env && env.tmdbPrimaryKey) keys.push(String(env.tmdbPrimaryKey).trim());
  if (env && env.tmdbFallbackKey) {
    const fb = String(env.tmdbFallbackKey).trim();
    if (fb && keys.indexOf(fb) === -1) keys.push(fb);
  }
  return keys;
}

async function fetchTmdbSeasonYear(base, key, tmdbId, seasonNum) {
  const sd = await fetchJson(
    base +
      "/tv/" +
      encodeURIComponent(String(tmdbId)) +
      "/season/" +
      encodeURIComponent(String(seasonNum)) +
      "?api_key=" +
      encodeURIComponent(key)
  );
  if (sd && sd.air_date) return String(sd.air_date).slice(0, 4);
  return "";
}

async function fetchTmdbMetadata(tmdbId, mediaType, env, seasonNum) {
  const base = getTmdbBase(env);
  const keys = getTmdbKeys(env);
  const tmdbPath = mediaType === "series" ? "/tv/" : "/movie/";

  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    const d = await fetchJson(
      base +
        tmdbPath +
        encodeURIComponent(String(tmdbId)) +
        "?api_key=" +
        encodeURIComponent(key) +
        "&language=vi-VN&append_to_response=external_ids"
    );
    if (!d) continue;
    const title = d.title || d.name || "";
    const origTitle = d.original_title || d.original_name || "";
    if (!title && !origTitle) continue;
    let year = String(d.release_date || d.first_air_date || "").slice(0, 4);
    if (mediaType === "series" && seasonNum > 0) {
      const sy = await fetchTmdbSeasonYear(base, key, tmdbId, seasonNum);
      if (sy) year = sy;
    }
    const imdbId =
      (d.imdb_id && String(d.imdb_id)) ||
      (d.external_ids && d.external_ids.imdb_id
        ? String(d.external_ids.imdb_id)
        : "");
    return {
      title: title,
      origTitle: origTitle,
      year: year,
      imdbId: imdbId,
      tmdbId: String(tmdbId),
      season: mediaType === "series" ? seasonNum : 0,
      mediaType: mediaType,
    };
  }
  return null;
}

async function fetchImdbMetadata(imdbId, mediaType, env, seasonNum) {
  const base = getTmdbBase(env);
  const keys = getTmdbKeys(env);

  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    const d = await fetchJson(
      base +
        "/find/" +
        encodeURIComponent(imdbId) +
        "?api_key=" +
        encodeURIComponent(key) +
        "&external_source=imdb_id&language=vi-VN"
    );
    if (!d) continue;
    const arr =
      mediaType === "series"
        ? d.tv_results && d.tv_results.length
          ? d.tv_results
          : d.movie_results
        : d.movie_results && d.movie_results.length
          ? d.movie_results
          : d.tv_results;
    if (arr && arr.length > 0) {
      const hit = arr[0];
      const title = hit.title || hit.name || "";
      const origTitle = hit.original_title || hit.original_name || "";
      if (!title && !origTitle) continue;
      let year = String(hit.release_date || hit.first_air_date || "").slice(0, 4);
      if (mediaType === "series" && seasonNum > 0 && hit.id) {
        const sy = await fetchTmdbSeasonYear(base, key, hit.id, seasonNum);
        if (sy) year = sy;
      }
      return {
        title: title,
        origTitle: origTitle,
        year: year,
        imdbId: imdbId,
        tmdbId: hit.id ? String(hit.id) : "",
        season: mediaType === "series" ? seasonNum : 0,
        mediaType: mediaType,
      };
    }
  }

  // Cinemeta fallback (works even when TMDB keys are absent)
  const cmType = mediaType === "series" ? "series" : "movie";
  const cm = await fetchJson(
    CINEMETA_BASE +
      "/meta/" +
      cmType +
      "/" +
      encodeURIComponent(imdbId) +
      ".json"
  );
  const m = cm && cm.meta;
  if (m && m.name) {
    let year = "";
    const ym = String(m.releaseInfo || m.year || "").match(/(19|20)\d{2}/);
    if (ym) year = ym[0];
    return {
      title: String(m.name),
      origTitle: String(m.originalName || m.name),
      year: year,
      imdbId: imdbId,
      tmdbId: "",
      season: mediaType === "series" ? seasonNum : 0,
      mediaType: mediaType,
    };
  }
  return null;
}

function addUniqueQuery(list, seen, q) {
  const s = String(q || "").trim();
  if (!s) return;
  const k = normText(s);
  if (!k || seen[k]) return;
  seen[k] = true;
  list.push(s);
}

function candidateIsSeries(cand) {
  const t = String((cand && cand.type) || "").toLowerCase();
  return t === "tv" || t === "series" || t === "hoathinh";
}

function scoreCandidate(cand, metaQuery) {
  if (!cand || !cand.slug) return -1;
  const candIsSeries = candidateIsSeries(cand);
  const wantSeries = metaQuery.mediaType === "series";

  const qNorms = [];
  const qSeen = {};
  const rawQueries = [metaQuery.origTitle, metaQuery.title];
  for (let i = 0; i < rawQueries.length; i++) {
    const n = normText(rawQueries[i]);
    if (n && !qSeen[n]) {
      qSeen[n] = true;
      qNorms.push(n);
    }
  }
  if (!qNorms.length) return -1;

  const candNorms = [
    normText(cand.name),
    normText(cand.origin_name),
    normText(String(cand.slug || "").replace(/-/g, " ")),
  ].filter(Boolean);
  if (!candNorms.length) return -1;

  let best = 0;
  for (let i = 0; i < qNorms.length; i++) {
    const qn = qNorms[i];
    for (let j = 0; j < candNorms.length; j++) {
      const cn = candNorms[j];
      let s = 0;
      if (cn === qn) {
        s = 100;
      } else if (qn.length >= 3 && (cn.indexOf(qn) !== -1 || qn.indexOf(cn) !== -1)) {
        s = 78;
      } else {
        const qTokens = qn.split(" ").filter(function (t) {
          return t.length >= 2;
        });
        if (qTokens.length > 0) {
          let matched = 0;
          for (let k = 0; k < qTokens.length; k++) {
            if (cn.indexOf(qTokens[k]) !== -1) matched++;
          }
          const ratio = matched / qTokens.length;
          if (ratio >= 0.75) s = Math.round(ratio * 72);
        }
      }
      if (s > best) best = s;
    }
  }
  if (best < 60) return -1;

  let score = best;
  if (candIsSeries === wantSeries) score += 15;
  else score -= 40;

  // Exact TMDB id match is a strong signal, but still ranked against year/season
  const wantTmdb = String(metaQuery.tmdbId || "").trim();
  const candTmdb = String(cand.tmdb_id || "").trim();
  if (wantTmdb && candTmdb && wantTmdb === candTmdb) {
    score += 120;
    if (wantSeries && metaQuery.season > 0) {
      const cs = parseInt(String(cand.season || "1"), 10) || 1;
      if (cs === Number(metaQuery.season)) score += 60;
    }
  }

  // Reject year mismatch > 2 when both years are known
  const qYear = parseInt(String(metaQuery.year || ""), 10);
  const cYear = parseInt(String(cand.year || ""), 10);
  if (isFinite(qYear) && qYear > 1900 && isFinite(cYear) && cYear > 1900) {
    const diff = Math.abs(qYear - cYear);
    if (diff > 2) return -1;
    if (diff === 0) score += 15;
    else if (diff === 1) score += 8;
  }

  return score >= 60 ? score : -1;
}

async function resolveExternalToSlug(metaQuery) {
  const queries = [];
  const seenQ = {};
  addUniqueQuery(queries, seenQ, metaQuery.origTitle);
  addUniqueQuery(queries, seenQ, metaQuery.title);
  if (!queries.length) return "";

  const seenSlug = {};
  let bestSlug = "";
  let bestScore = -1;

  for (let i = 0; i < queries.length; i++) {
    const data = await apiGet(
      "/tim-kiem?q=" +
        encodeURIComponent(queries[i]) +
        "&page=1&limit=20"
    );
    const items = data && Array.isArray(data.items) ? data.items : [];
    for (let j = 0; j < items.length; j++) {
      const cand = items[j];
      if (!cand || !cand.slug || seenSlug[cand.slug]) continue;
      seenSlug[cand.slug] = true;
      const sc = scoreCandidate(cand, metaQuery);
      if (sc > bestScore) {
        bestScore = sc;
        bestSlug = cand.slug;
      }
    }
  }

  return bestScore >= 60 ? bestSlug : "";
}

// ============================================================
// Stream Resolution
// ============================================================

function pickVodphimEntries(data, series, episode) {
  const out = [];
  const servers = Array.isArray(data && data.episodes) ? data.episodes : [];
  for (let i = 0; i < servers.length; i++) {
    const srv = servers[i];
    const list = Array.isArray(srv && srv.server_data) ? srv.server_data : [];
    if (!list.length) continue;
    let picked = null;
    if (series) {
      for (let j = 0; j < list.length; j++) {
        if (parseEpNumber(list[j]) === episode) {
          picked = list[j];
          break;
        }
      }
    } else {
      picked = list[0];
    }
    if (picked) {
      out.push({ serverName: srv.server_name || "Vietsub", ep: picked });
    }
  }
  return out;
}

function buildHlsCard(opts) {
  const headers = opts.headers;
  const behaviorHints = {
    notWebReady: false,
    bingeGroup: "vodphim-" + opts.slug,
    localProxy: {
      enabled: true,
      mode: "hls-rewrite",
      autoUnwrapTs: true,
      headers: headers,
    },
    proxyHeaders: {
      request: headers,
    },
  };
  const card = {
    name: opts.name,
    title: opts.title,
    url: opts.url,
    type: "hls",
    behaviorHints: behaviorHints,
    _score: opts.score || 0,
  };
  if (opts.subs && opts.subs.length) card.subtitles = opts.subs;
  return card;
}

async function resolveStreams(data, slug, season, episode) {
  const m = data.movie;
  const series = isSeries(m, data.episodes);
  const vpEntries = pickVodphimEntries(data, series, episode);
  if (!vpEntries.length) return [];

  const startMs = Date.now();

  const ofPromise = getOnflix(slug);
  const subsPromises = vpEntries.map(function (ent) {
    return getSubtitles(ent.ep && ent.ep.episode_id);
  });
  const ofRes = await Promise.all([ofPromise, Promise.all(subsPromises)]);
  const onflix = ofRes[0] || { movie: null, episodes: [] };
  const subsByEntry = ofRes[1] || [];

  const useOnflix =
    onflix &&
    onflix.movie &&
    identityMatches(m, onflix.movie) &&
    Array.isArray(onflix.episodes) &&
    onflix.episodes.length > 0;

  const candidates = [];
  if (useOnflix) {
    for (let i = 0; i < vpEntries.length; i++) {
      const ent = vpEntries[i];
      const subs = subsByEntry[i] || [];
      const epId = String((ent.ep && ent.ep.episode_id) || "");
      let target = null;
      for (let j = 0; j < onflix.episodes.length; j++) {
        const e = onflix.episodes[j];
        if (epId && String((e && e.link_embed) || "").indexOf(epId) !== -1) {
          target = e;
          break;
        }
      }
      const nameKey = target
        ? normText(target.name)
        : normText((ent.ep && (ent.ep.name || ent.ep.slug)) || "");
      const typeKey = target ? normText(target.type) : audioType(ent.serverName);

      for (let j = 0; j < onflix.episodes.length; j++) {
        const e = onflix.episodes[j];
        if (!e || (target && e === target)) continue;
        const src = normText(e.src);
        if (src === "sn") continue;
        if (String(e.link_embed || "").toLowerCase().indexOf("playembed.vip") !== -1)
          continue;
        if (normText(e.name) !== nameKey) continue;
        const et = normText(e.type);
        if (typeKey && et && et !== typeKey) continue;
        if (!e.link_m3u8 && !e.link_embed) continue;
        candidates.push({ ent: ent, alt: e, subs: subs });
      }
    }
  }

  const streams = [];
  const seen = {};
  let ncBootstraps = 0;

  function addStream(s) {
    const key = s.url ? "u:" + s.url : "e:" + s.externalUrl;
    if (seen[key]) return;
    seen[key] = true;
    streams.push(s);
  }

  await Promise.all(
    candidates.map(async function (cand) {
      if (Date.now() - startMs >= STREAM_BUDGET_MS) return;
      const ent = cand.ent;
      const alt = cand.alt;
      const subs = cand.subs || [];
      const src = normText(alt.src);
      const serverName = alt.server_name || ent.serverName || "VodPhim";
      const audio = audioLabel(ent.serverName, alt.type);
      const quality = String(m.quality || "").trim();
      const epName = String((ent.ep && ent.ep.name) || "").trim();
      const epLabel = series
        ? "Tập " + episode
        : epName && !/^full$/i.test(epName)
          ? epName
          : "Full";
      const title = [m.name, epLabel, quality].filter(Boolean).join(" — ");
      const tags = /4k|uhd|2160/i.test(quality) ? "[4K] " : "";
      const name = tags + "VodPhim · " + audio + "\n" + serverName;

      try {
        const embedUrl =
          (alt.link_embed && /^https:\/\//i.test(alt.link_embed)
            ? alt.link_embed
            : "") || decodeNcPlaylistParam(alt.link_m3u8 || "");

        if (src === "nc" || /streamc\.xyz/i.test(embedUrl)) {
          if (!embedUrl) return;
          if (ncBootstraps >= MAX_NC_BOOTSTRAPS) return;
          ncBootstraps++;
          const boot = await ncBootstrap(embedUrl);
          const origin = originOfUrl(embedUrl);
          const headers = {
            "User-Agent": UA_MOBILE,
            Accept: "*/*",
            Referer: boot.referer,
            Origin: origin,
          };
          addStream(
            buildHlsCard({
              name: name,
              title: title,
              url: boot.playlist,
              subs: subs,
              slug: slug,
              headers: headers,
              score: 80,
            })
          );
          return;
        }

        const m3u8 = alt.link_m3u8;
        if (m3u8 && /^https?:\/\//i.test(m3u8)) {
          if (/ss\.onflixstream\.site/i.test(m3u8)) {
            const decoded = decodeNcPlaylistParam(m3u8);
            if (!decoded) return;
            if (ncBootstraps >= MAX_NC_BOOTSTRAPS) return;
            ncBootstraps++;
            const boot = await ncBootstrap(decoded);
            const origin = originOfUrl(decoded);
            const headers = {
              "User-Agent": UA_MOBILE,
              Accept: "*/*",
              Referer: boot.referer,
              Origin: origin,
            };
            addStream(
              buildHlsCard({
                name: name,
                title: title,
                url: boot.playlist,
                subs: subs,
                slug: slug,
                headers: headers,
                score: 80,
              })
            );
            return;
          }
          const ok = await probeM3u8(m3u8);
          if (!ok) return;
          const headers = {
            "User-Agent": UA,
            Accept: "*/*",
            Referer: ONFLIX + "/",
            Origin: ONFLIX,
          };
          addStream(
            buildHlsCard({
              name: name,
              title: title,
              url: m3u8,
              subs: subs,
              slug: slug,
              headers: headers,
              score: src === "pa" ? 100 : 60,
            })
          );
        }
      } catch (_) {}
    })
  );

  streams.sort(function (a, b) {
    return (b._score || 0) - (a._score || 0);
  });
  for (let i = 0; i < streams.length; i++) delete streams[i]._score;

  if (!streams.length) {
    const first = vpEntries[0].ep;
    const watchUrl =
      SITE +
      "/xem-phim/" +
      encodeURIComponent(slug) +
      (first && first.episode_id
        ? "?ep=" + encodeURIComponent(first.episode_id)
        : "");
    streams.push({
      name: "VodPhim Web\nMở trên trình duyệt",
      title: [m.name, series ? "Tập " + episode : "Full", "Nguồn playembed (Turnstile)"]
        .filter(Boolean)
        .join(" — "),
      externalUrl: watchUrl,
      behaviorHints: { notWebReady: true },
    });
  }

  return streams;
}

// ============================================================
// Stremio Local JS Handlers
// ============================================================

async function handleCatalog({ type, id, catalogId, extra }) {
  try {
    const stremioType = type === "series" || type === "tv" ? "series" : "movie";
    const catId = String(catalogId || id || "");
    const skip = Math.max(0, parseInt((extra && extra.skip) || "0", 10) || 0);
    const kw = String((extra && (extra.search || extra.keyword)) || "").trim();

    if (kw || catId === "vodphim_search") {
      if (!kw || skip > 0) return { metas: [] };
      const data = await apiGet(
        "/tim-kiem?q=" + encodeURIComponent(kw) + "&page=1&limit=40"
      );
      const items = data && Array.isArray(data.items) ? data.items : [];
      return {
        metas: items
          .filter(function (m) {
            return itemMatchesType(m, stremioType);
          })
          .map(function (m) {
            return catalogItem(m, stremioType);
          }),
      };
    }

    if (catId === "vodphim_4k") {
      if (skip > 0) return { metas: [] };
      const t = stremioType === "series" ? "tv" : "single";
      const data = await apiGet(
        "/danh-sach/phim?type=" + t + "&sort=modified.time&limit=100&page=1"
      );
      const items = data && Array.isArray(data.items) ? data.items : [];
      return {
        metas: items
          .filter(function (m) {
            return /4k|uhd|2160/i.test(String((m && m.quality) || ""));
          })
          .map(function (m) {
            return catalogItem(m, stremioType);
          }),
      };
    }

    const limit = 24;
    const page = Math.floor(skip / limit) + 1;

    if (catId === "vodphim_single" && stremioType === "movie") {
      const data = await apiGet(
        "/danh-sach/phim?type=single&sort=modified.time&limit=" +
          limit +
          "&page=" +
          page
      );
      const items = data && Array.isArray(data.items) ? data.items : [];
      return {
        metas: items.map(function (m) {
          return catalogItem(m, "movie");
        }),
      };
    }

    if (catId === "vodphim_tv" && stremioType === "series") {
      const data = await apiGet(
        "/danh-sach/phim?type=tv&sort=modified.time&limit=" +
          limit +
          "&page=" +
          page
      );
      const items = data && Array.isArray(data.items) ? data.items : [];
      return {
        metas: items.map(function (m) {
          return catalogItem(m, "series");
        }),
      };
    }

    if (catId === "vodphim_theater" && stremioType === "movie") {
      const data = await apiGet(
        "/danh-sach/phim?type=theater&sort=modified.time&limit=" +
          limit +
          "&page=" +
          page
      );
      const items = data && Array.isArray(data.items) ? data.items : [];
      return {
        metas: items.map(function (m) {
          return catalogItem(m, "movie");
        }),
      };
    }

    if (catId === "vodphim_ongoing") {
      const data = await apiGet(
        "/danh-sach/phim?type=ongoing&sort=modified.time&limit=" +
          limit +
          "&page=" +
          page
      );
      const items = data && Array.isArray(data.items) ? data.items : [];
      return {
        metas: items
          .filter(function (m) {
            return itemMatchesType(m, stremioType);
          })
          .map(function (m) {
            return catalogItem(m, stremioType);
          }),
      };
    }

    // vodphim_new (default)
    const t = stremioType === "series" ? "tv" : "single";
    const data = await apiGet(
      "/danh-sach/phim?type=" +
        t +
        "&sort=modified.time&limit=" +
        limit +
        "&page=" +
        page
    );
    const items = data && Array.isArray(data.items) ? data.items : [];
    return {
      metas: items.map(function (m) {
        return catalogItem(m, stremioType);
      }),
    };
  } catch (_) {
    return { metas: [] };
  }
}

async function handleMeta({ type, id }) {
  try {
    const rawId = String(id || "").trim();
    if (!rawId) return { meta: null };
    const rest =
      rawId.indexOf(ID_PREFIX) === 0 ? rawId.slice(ID_PREFIX.length) : rawId;
    const slug = String(rest.split(":")[0] || "").trim();
    if (!slug) return { meta: null };

    const data = await apiGet("/phim/" + encodeURIComponent(slug));
    if (!data || !data.movie) return { meta: null };
    const m = data.movie;

    const poster = m.poster_url || m.thumb_url || DEFAULT_LOGO;
    const series = isSeries(m, data.episodes);
    const metaType = type === "series" || series ? "series" : "movie";
    const season = epSeason(m);
    const eps = collectEpisodes(data);
    const thumb = m.thumb_url || poster;

    let videos;
    if (!series) {
      videos = [
        {
          id: baseItemId(slug),
          title: m.name || slug,
          released: safeIsoYear(m.year),
          overview: stripHtml(m.content || "").slice(0, 500),
          thumbnail: thumb,
        },
      ];
    } else {
      videos = eps.list.map(function (e) {
        return {
          id: videoId(slug, season, e.episode),
          title:
            e.title && !/^tập\s*\d+$/i.test(e.title)
              ? e.title
              : "Tập " + e.episode,
          season: season,
          episode: e.episode,
          overview: "",
          thumbnail: thumb,
        };
      });
    }

    const meta = {
      id: baseItemId(slug),
      type: metaType,
      name: m.name || slug,
      poster: poster,
      posterShape: "poster",
      background: thumb,
      description: stripHtml(m.content || ""),
      videos: videos,
      behaviorHints: series ? {} : { defaultVideoId: baseItemId(slug) },
    };
    if (m.origin_name) meta.originalName = m.origin_name;
    if (m.year) {
      meta.releaseInfo = String(m.year);
      const iso = safeIsoYear(m.year);
      if (iso) meta.released = iso;
    }
    if (m.tmdb && m.tmdb.vote_average) {
      meta.imdbRating = String(m.tmdb.vote_average);
    }
    const genres = namesOf(m.category);
    if (genres.length > 0) meta.genres = genres;
    if (Array.isArray(m.actor) && m.actor.length > 0) meta.cast = m.actor;
    if (Array.isArray(m.director) && m.director.length > 0) meta.director = m.director;
    if (m.time) meta.runtime = String(m.time);
    // Aio-Stream MetaDto.country is a String (comma-separated); an array would fail Moshi parsing
    const countries = namesOf(m.country);
    if (countries.length > 0) meta.country = countries.join(", ");

    return { meta: meta };
  } catch (_) {
    return { meta: null };
  }
}

async function handleStream({ type, id, env }) {
  try {
    const rawId = String(id || "").trim();
    if (!rawId) return { streams: [] };
    const parts = rawId.split(":");
    const prefix = String(parts[0] || "").toLowerCase();
    const stremioType = type === "series" || type === "tv" ? "series" : "movie";
    let isSeriesReq = stremioType === "series";
    let slug = "";
    let season = null;
    let episode = null;

    if (prefix === "vodphim") {
      slug = String(parts[1] || "").trim();
      if (!slug) return { streams: [] };
      if (parts.length >= 4) {
        season = parseInt(parts[2] || "1", 10) || 1;
        episode = parseInt(parts[3] || "1", 10) || 1;
        isSeriesReq = true;
      }
    } else if (prefix === "tmdb") {
      const tmdbId = parseInt(parts[1] || "", 10);
      if (!tmdbId) return { streams: [] };
      if (isSeriesReq || parts.length >= 4) {
        isSeriesReq = true;
        season = parseInt(parts[2] || "1", 10) || 1;
        episode = parseInt(parts[3] || "1", 10) || 1;
      }
      const metaQuery = await fetchTmdbMetadata(
        tmdbId,
        isSeriesReq ? "series" : "movie",
        env,
        season || 1
      );
      if (!metaQuery) return { streams: [] };
      slug = await resolveExternalToSlug(metaQuery);
    } else if (prefix === "imdb" || /^tt\d+$/i.test(prefix)) {
      const isImdbPrefix = prefix === "imdb";
      const imdbId = isImdbPrefix ? String(parts[1] || "") : String(parts[0] || "");
      if (!imdbId) return { streams: [] };
      const sArg = isImdbPrefix ? parts[2] : parts[1];
      const eArg = isImdbPrefix ? parts[3] : parts[2];
      if (isSeriesReq || (sArg != null && eArg != null)) {
        isSeriesReq = true;
        season = parseInt(sArg || "1", 10) || 1;
        episode = parseInt(eArg || "1", 10) || 1;
      }
      const metaQuery = await fetchImdbMetadata(
        imdbId,
        isSeriesReq ? "series" : "movie",
        env,
        season || 1
      );
      if (!metaQuery) return { streams: [] };
      slug = await resolveExternalToSlug(metaQuery);
    } else {
      return { streams: [] };
    }

    if (!slug) return { streams: [] };

    const data = await apiGet("/phim/" + encodeURIComponent(slug));
    if (!data || !data.movie) return { streams: [] };
    const m = data.movie;
    const series = isSeries(m, data.episodes);

    if (series && (season == null || episode == null)) {
      season = epSeason(m);
      episode = 1;
    }
    if (season == null) season = epSeason(m);
    if (episode == null) episode = 1;

    const streams = await resolveStreams(data, slug, season, episode);
    return { streams: streams };
  } catch (_) {
    return { streams: [] };
  }
}

module.exports = {
  manifest,
  handleCatalog,
  handleMeta,
  handleStream,
};
