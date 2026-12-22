/**
 * Nothing-P • Bắp Phim — Online Local Stremio Addon for Aio-Stream
 *
 * Runs directly on the user's device inside QuickJS + OkHttp + LocalProxyHttpServer:
 *  - Public JSON API from https://bapphim.com/phim/api (zero external deps, ES2020)
 *  - Catalogs: Phim Lẻ Mới, Phim Bộ Mới (with search), Phim Lẻ 4K, Phim Bộ 4K
 *  - Supports native bapphim:<slug>[:season:episode] IDs and cross-addon tmdb: / imdb: / tt IDs
 *    with strict Identity Hard-Gate (exact imdb.id or normalized title/origin_name + year + type)
 *  - Prioritizes playable HLS streams: [4K] → [VIP] → [FHD] → normal → backup
 *  - Emits behaviorHints.localProxy (hls-rewrite) with Referer/Origin headers;
 *    autoUnwrapTs: true for PNG-disguised streamvsmov.com/HLS segments,
 *    autoUnwrapTs: false for darkbytes.xyz AES-128 fMP4 streams to avoid 32KB peek overhead
 */

const SITE = "https://bapphim.com/phim";
const API = SITE + "/api";
const ORIGIN = "https://bapphim.com";
const DEFAULT_TMDB_BASE = "https://api.themoviedb.org/3";
const CINEMETA_BASE = "https://v3-cinemeta.strem.io";
const UA =
  "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";

const ADDON_ID = "community.bapphim.local";
const ADDON_VERSION = "1.0.1";
const ID_PREFIX = "bapphim:";
const DEFAULT_LOGO = "https://bapphim.com/bap-phim-logo.png";
const DEFAULT_BACKGROUND = "https://bapphim.com/phim/bap-phim-og.jpg";

const STREAM_BUDGET_MS = 18000;
const MAX_COBE_STREAM_CALLS = 10;

const manifest = {
  id: ADDON_ID,
  version: ADDON_VERSION,
  name: "Nothing-P • Bắp Phim",
  description:
    "Phim 4K, Phim Lẻ & Phim Bộ Vietsub/Thuyết Minh/Song Ngữ từ bapphim.com (tìm kiếm, Mới cập nhật, Phim 4K, tự khớp TMDB/IMDb, ưu tiên 4K → VIP → FHD, tự bóc segment PNG ngụy trang qua Local Proxy)",
  logo: DEFAULT_LOGO,
  background: DEFAULT_BACKGROUND,
  idPrefixes: ["bapphim", "tmdb", "imdb", "tt"],
  types: ["movie", "series"],
  resources: [
    "catalog",
    { name: "meta", types: ["movie", "series"], idPrefixes: ["bapphim"] },
    {
      name: "stream",
      types: ["movie", "series"],
      idPrefixes: ["bapphim", "tmdb", "imdb", "tt"],
    },
  ],
  catalogs: [
    {
      type: "movie",
      id: "bapphim_new",
      name: "Bắp Phim • Phim Lẻ Mới",
      extra: [
        { name: "search", isRequired: false },
        { name: "skip", isRequired: false },
      ],
    },
    {
      type: "series",
      id: "bapphim_new",
      name: "Bắp Phim • Phim Bộ Mới",
      extra: [
        { name: "search", isRequired: false },
        { name: "skip", isRequired: false },
      ],
    },
    {
      type: "movie",
      id: "bapphim_4k",
      name: "Bắp Phim • Phim Lẻ 4K",
      extra: [{ name: "skip", isRequired: false }],
    },
    {
      type: "series",
      id: "bapphim_4k",
      name: "Bắp Phim • Phim Bộ 4K",
      extra: [{ name: "skip", isRequired: false }],
    },
  ],
};

// ============================================================
// Pure-JS HTTP & Text Helpers (ES2020 / QuickJS Compliant)
// ============================================================

async function apiGet(path) {
  try {
    const res = await fetch(API + path, {
      headers: {
        "User-Agent": UA,
        Accept: "application/json",
        Referer: SITE + "/",
        Origin: ORIGIN,
      },
    });
    if (!res || !res.ok) return null;
    return await res.json();
  } catch (_) {
    return null;
  }
}

async function fetchJson(url) {
  try {
    const res = await fetch(url, {
      headers: {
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

function safeIsoDate(val) {
  if (!val) return undefined;
  try {
    const d = new Date(val);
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

function normalizeMatchText(str) {
  return foldVietnamese(str)
    .replace(/\b(vietsub|thuyet minh|long tieng|song ngu|phu de|full|hd|fhd|1080p|720p|4k|uhd|2160p)\b/gi, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function parseEpNumber(ep) {
  const raw = String((ep && (ep.name || ep.slug)) || "").trim();
  const m = raw.match(/(\d+)/);
  if (m) return Number(m[1]);
  return 1;
}

function epSeason(ep) {
  const s = Number(ep && ep.seasonNumber);
  return isFinite(s) && s > 0 ? s : 1;
}

function collectEpisodes(m) {
  const seen = {};
  const list = [];
  let maxEp = 1;
  const servers = Array.isArray(m && m.servers) ? m.servers : [];
  for (let i = 0; i < servers.length; i++) {
    const srv = servers[i];
    const eps = Array.isArray(srv && srv.episodes) ? srv.episodes : [];
    for (let j = 0; j < eps.length; j++) {
      const ep = eps[j];
      if (!ep) continue;
      const season = epSeason(ep);
      const episode = parseEpNumber(ep);
      if (episode > maxEp) maxEp = episode;
      const k = season + "-" + episode;
      if (!Object.prototype.hasOwnProperty.call(seen, k)) {
        seen[k] = true;
        const name = String(ep.name || "").trim() || "Tập " + episode;
        list.push({
          season: season,
          episode: episode,
          title: name,
          released: ep.airDate || null,
        });
      }
    }
  }
  list.sort(function (a, b) {
    return a.season !== b.season ? a.season - b.season : a.episode - b.episode;
  });
  return { list: list, maxEp: maxEp };
}

function isSeriesMovie(m) {
  if (!m) return false;
  const t = String(m.type || "").toLowerCase();
  if (t === "series" || t === "tvshow" || t === "hoathinh") return true;
  if (t === "single") return false;
  return collectEpisodes(m).maxEp > 1;
}

function baseItemId(slug) {
  return ID_PREFIX + slug;
}

function videoId(slug, season, episode) {
  return ID_PREFIX + slug + ":" + season + ":" + episode;
}

function catalogItem(m, type) {
  const poster =
    m.poster_url || m.thumb_url || m.image_name || DEFAULT_LOGO;
  const desc = stripHtml(m.content || "");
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
  if (m.imdb && m.imdb.vote_average) {
    meta.imdbRating = String(m.imdb.vote_average);
  }
  if (Array.isArray(m.category) && m.category.length > 0) {
    meta.genres = m.category;
  }
  return meta;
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
  if (sd && sd.air_date) {
    return String(sd.air_date).slice(0, 4);
  }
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
      mediaType: mediaType,
    };
  }
  return null;
}

function addUniqueQuery(list, seen, q) {
  const s = String(q || "").trim();
  if (!s) return;
  const k = foldVietnamese(s);
  if (!k || seen[k]) return;
  seen[k] = true;
  list.push(s);
}

function scoreCandidate(cand, metaQuery) {
  if (!cand || !cand.slug) return -1;
  const candIsSeries = isSeriesMovie(cand);
  const wantSeries = metaQuery.mediaType === "series";

  // 1. Exact IMDb ID match + matching media type wins immediately
  const candImdb =
    cand.imdb && cand.imdb.id ? String(cand.imdb.id).trim().toLowerCase() : "";
  const wantImdb = metaQuery.imdbId
    ? String(metaQuery.imdbId).trim().toLowerCase()
    : "";
  if (wantImdb && candImdb && candImdb === wantImdb && candIsSeries === wantSeries) {
    return 1000;
  }

  // 2. Normalized title / origin_name / slug match
  const qNorms = [];
  const qSeen = {};
  const rawQueries = [metaQuery.origTitle, metaQuery.title];
  for (let i = 0; i < rawQueries.length; i++) {
    const n = normalizeMatchText(rawQueries[i]);
    if (n && !qSeen[n]) {
      qSeen[n] = true;
      qNorms.push(n);
    }
  }
  if (!qNorms.length) return -1;

  const candNorms = [
    normalizeMatchText(cand.name),
    normalizeMatchText(cand.origin_name),
    normalizeMatchText(String(cand.slug || "").replace(/-/g, " ")),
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
        const qTokens = qn.split(" ").filter(function (t) { return t.length >= 2; });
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

  const apiType = metaQuery.mediaType === "series" ? "series" : "movie";
  const seenSlug = {};
  let bestSlug = "";
  let bestScore = -1;

  for (let i = 0; i < queries.length; i++) {
    const q = queries[i];
    const data = await apiGet(
      "/cobe/catalog?keyword=" +
        encodeURIComponent(q) +
        "&type=" +
        apiType +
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
      if (bestScore >= 1000) return bestSlug;
    }
  }

  return bestScore >= 60 ? bestSlug : "";
}

// ============================================================
// Stream Selection & Tagging
// ============================================================

const RE_4K = /(^|[^a-z0-9])(4k|uhd|2160p?)([^a-z0-9]|$)/;
const RE_VIP = /(^|[^a-z0-9])(vip|premium)([^a-z0-9]|$)/;
const RE_FHD = /(fhd|fullhd|1080p?)/;
const RE_BACKUP = /(dự phòng|du phong|bapduphong|backup|server mới|server moi)/;

function streamTags(text) {
  const t = " " + String(text || "").toLowerCase() + " ";
  const tags = [];
  let score = 0;
  const is4k = RE_4K.test(t);
  if (is4k) {
    tags.push("4K");
    score += 100;
  }
  if (RE_VIP.test(t)) {
    tags.push("VIP");
    score += 60;
  }
  if (!is4k && RE_FHD.test(t)) {
    tags.push("FHD");
    score += 20;
  }
  return { tags: tags, score: score };
}

function labelOf(kindLabel, tags) {
  const prefix = tags.map(function (t) { return "[" + t + "]"; }).join(" ");
  return (prefix ? prefix + " " : "") + kindLabel;
}

function pickEpisodes(m, season, episode) {
  const servers = Array.isArray(m && m.servers) ? m.servers : [];
  const out = [];
  for (let i = 0; i < servers.length; i++) {
    const srv = servers[i];
    const eps = Array.isArray(srv && srv.episodes) ? srv.episodes : [];
    if (!eps.length) continue;
    let matched;
    if (season != null && episode != null) {
      matched = eps.filter(function (ep) {
        return epSeason(ep) === season && parseEpNumber(ep) === episode;
      });
    } else {
      matched = [eps[0]];
    }
    for (let j = 0; j < matched.length; j++) {
      const ep = matched[j];
      const serverName = (srv && srv.serverName) || (ep && ep.server) || "Bắp Phim";
      const epName = (ep && ep.name) || "";
      const tagInfo = streamTags([serverName, ep && ep.slug, epName].filter(Boolean).join(" "));
      const isBackup = RE_BACKUP.test(String(serverName).toLowerCase());
      const prelimScore = tagInfo.score + (srv && srv.kind === "hls" ? 5 : 0) - (isBackup ? 40 : 0);
      out.push({
        server: srv,
        ep: ep,
        serverName: serverName,
        epName: epName,
        tags: tagInfo.tags,
        score: tagInfo.score,
        isBackup: isBackup,
        prelimScore: prelimScore,
      });
    }
  }
  out.sort(function (a, b) {
    return b.prelimScore - a.prelimScore;
  });
  return out;
}

const RE_CHOPHIM_BLOCKED = /(?:^|\/\/|\.)chophim(?:-cdn\.fun|\.skin)(?:[/:?#]|$)/i;

function isBlockedChophimUrl(rawUrl) {
  return RE_CHOPHIM_BLOCKED.test(String(rawUrl || "").trim());
}

function buildLocalProxyHint(autoUnwrapTs) {
  return {
    enabled: true,
    mode: "hls-rewrite",
    autoUnwrapTs: Boolean(autoUnwrapTs),
    headers: {
      Referer: SITE + "/",
      Origin: ORIGIN,
    },
  };
}

function mapSubtitles(list, epId) {
  if (!Array.isArray(list)) return undefined;
  const out = [];
  for (let i = 0; i < list.length; i++) {
    const s = list[i];
    if (!s || !s.url) continue;
    const lbl = String(s.label || "vi").toLowerCase();
    let lang = String(s.label || "und").slice(0, 8);
    if (lbl.indexOf("việt") !== -1 || lbl.indexOf("viet") !== -1) {
      lang = "vie";
    } else if (lbl.indexOf("anh") !== -1 || lbl.indexOf("english") !== -1) {
      lang = "eng";
    }
    out.push({
      id: "bp-" + epId + "-" + i,
      url: s.url,
      lang: lang,
    });
  }
  return out.length > 0 ? out : undefined;
}

async function resolveStreamsForMovie(m, slug, season, episode) {
  const picks = pickEpisodes(m, season, episode);
  const quality = [m.quality, m.lang].filter(Boolean).join(" · ");
  const startMs = Date.now();
  let cobeCalls = 0;
  const rawStreams = [];

  for (let i = 0; i < picks.length; i++) {
    if (Date.now() - startMs >= STREAM_BUDGET_MS) break;
    const p = picks[i];
    const kind = (p.server && p.server.kind) || "";
    const ep = p.ep;
    if (!ep) continue;

    if (kind === "hls" && ep.link_m3u8 && /^https?:\/\//i.test(String(ep.link_m3u8))) {
      const hlsUrl = String(ep.link_m3u8).trim();
      if (isBlockedChophimUrl(hlsUrl)) continue;
      rawStreams.push({
        name: labelOf("Bắp Phim", p.tags) + "\n" + p.serverName,
        title: [m.name, p.epName, quality].filter(Boolean).join(" — "),
        url: hlsUrl,
        type: "hls",
        behaviorHints: {
          notWebReady: false,
          bingeGroup: "bapphim-" + slug,
          localProxy: buildLocalProxyHint(true),
        },
        _score: p.score + 10 - (p.isBackup ? 40 : 0),
      });
      continue;
    }

    if (ep.id != null && cobeCalls < MAX_COBE_STREAM_CALLS) {
      cobeCalls++;
      const data = await apiGet("/cobe/stream/" + encodeURIComponent(String(ep.id)));
      if (!data || !data.ok || !data.playUrl) continue;

      const playUrl = String(data.playUrl).trim();
      const playable =
        data.mode === "hls" &&
        /^https?:\/\//i.test(playUrl) &&
        !/\.php(\?|$)/i.test(playUrl) &&
        !isBlockedChophimUrl(playUrl);
      if (!playable) continue;

      const ds = String(data.server || "").trim();
      const finalServer =
        p.serverName && p.serverName !== "Bắp Phim" ? p.serverName : ds || p.serverName;
      const t2 = streamTags(
        [finalServer, p.serverName, ep.slug, p.epName].filter(Boolean).join(" ")
      );
      const subs = mapSubtitles(data.subtitles, ep.id);
      const isAes4k =
        /darkbytes\.xyz/i.test(playUrl) &&
        (/aes-/i.test(playUrl) || /\/mirror\//i.test(playUrl));

      const entry = {
        name: labelOf("Bắp Phim", t2.tags) + "\n" + finalServer,
        title: [m.name, p.epName, quality || data.mode || "HLS"]
          .filter(Boolean)
          .join(" — "),
        url: playUrl,
        type: "hls",
        behaviorHints: {
          notWebReady: false,
          bingeGroup: "bapphim-" + slug,
          localProxy: buildLocalProxyHint(!isAes4k),
        },
        _score: t2.score + 10 - (p.isBackup ? 40 : 0),
      };
      if (subs) entry.subtitles = subs;
      rawStreams.push(entry);
    }
  }

  // Dedupe by URL keeping highest score, then sort descending
  const seen = {};
  const unique = [];
  for (let i = 0; i < rawStreams.length; i++) {
    const s = rawStreams[i];
    const key = s.url;
    if (!Object.prototype.hasOwnProperty.call(seen, key)) {
      seen[key] = unique.length;
      unique.push(s);
    } else {
      const idx = seen[key];
      if ((s._score || 0) > (unique[idx]._score || 0)) {
        unique[idx] = s;
      }
    }
  }
  unique.sort(function (a, b) {
    return (b._score || 0) - (a._score || 0);
  });
  for (let i = 0; i < unique.length; i++) {
    delete unique[i]._score;
  }
  return unique;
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

    if (kw || catId === "bapphim_search") {
      if (!kw || skip > 0) return { metas: [] };
      const data = await apiGet(
        "/cobe/catalog?keyword=" +
          encodeURIComponent(kw) +
          "&type=" +
          stremioType +
          "&page=1&limit=40"
      );
      const items = data && Array.isArray(data.items) ? data.items : [];
      return {
        metas: items.map(function (m) { return catalogItem(m, stremioType); }),
      };
    }

    if (catId === "bapphim_4k") {
      if (skip > 0) return { metas: [] };
      const data = await apiGet("/cobe/topic/phim-4k");
      const items = data && Array.isArray(data.items) ? data.items : [];
      return {
        metas: items
          .filter(function (m) {
            return stremioType === "series" ? isSeriesMovie(m) : !isSeriesMovie(m);
          })
          .map(function (m) { return catalogItem(m, stremioType); }),
      };
    }

    const limit = 24;
    const page = Math.floor(skip / limit) + 1;
    const data = await apiGet(
      "/cobe/catalog?type=" + stremioType + "&page=" + page + "&limit=" + limit
    );
    const items = data && Array.isArray(data.items) ? data.items : [];
    return {
      metas: items.map(function (m) { return catalogItem(m, stremioType); }),
    };
  } catch (_) {
    return { metas: [] };
  }
}

async function handleMeta({ type, id }) {
  try {
    const rawId = String(id || "").trim();
    if (!rawId) return { meta: null };
    const rest = rawId.indexOf(ID_PREFIX) === 0 ? rawId.slice(ID_PREFIX.length) : rawId;
    const slug = String(rest.split(":")[0] || "").trim();
    if (!slug) return { meta: null };

    const data = await apiGet("/cobe/movie/" + encodeURIComponent(slug));
    if (!data || !data.ok || !data.movie) return { meta: null };
    const m = data.movie;

    const poster = m.poster_url || m.thumb_url || m.image_name || undefined;
    const series = isSeriesMovie(m);
    const metaType = type === "series" || series ? "series" : "movie";
    const eps = collectEpisodes(m);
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
          id: videoId(slug, e.season, e.episode),
          title:
            e.title && e.title !== "Tập " + e.episode
              ? e.title
              : "Tập " + e.episode,
          season: e.season,
          episode: e.episode,
          released: safeIsoDate(e.released),
          overview: "",
          thumbnail: thumb,
        };
      });
    }

    const meta = {
      id: baseItemId(slug),
      type: metaType,
      name: m.name || slug,
      posterShape: "poster",
      description: stripHtml(m.content || ""),
      videos: videos,
      behaviorHints: series ? {} : { defaultVideoId: baseItemId(slug) },
    };
    if (m.origin_name) meta.originalName = m.origin_name;
    if (poster) meta.poster = poster;
    if (thumb) meta.background = thumb;
    if (m.year) {
      meta.releaseInfo = String(m.year);
      const iso = safeIsoYear(m.year);
      if (iso) meta.released = iso;
    }
    if (m.imdb && m.imdb.vote_average) {
      meta.imdbRating = String(m.imdb.vote_average);
    }
    if (Array.isArray(m.category) && m.category.length > 0) meta.genres = m.category;
    if (Array.isArray(m.actor) && m.actor.length > 0) meta.cast = m.actor;
    if (Array.isArray(m.director) && m.director.length > 0) meta.director = m.director;
    if (m.time) meta.runtime = String(m.time);
    if (Array.isArray(m.country) && m.country.length > 0) meta.country = m.country;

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

    if (prefix === "bapphim") {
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

    const data = await apiGet("/cobe/movie/" + encodeURIComponent(slug));
    if (!data || !data.ok || !data.movie) return { streams: [] };
    const m = data.movie;

    if (season == null && isSeriesMovie(m)) {
      season = 1;
      episode = 1;
    }

    const streams = await resolveStreamsForMovie(m, slug, season, episode);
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
