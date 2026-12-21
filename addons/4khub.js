
/* --------------------------- audio metadata parser --------------------------- */

function canonicalAudioLang(s) {
  const x = String(s || "").toLowerCase();
  if (x === "hindi") return "Hindi";
  if (x === "english") return "English";
  if (x === "tamil") return "Tamil";
  if (x === "telugu") return "Telugu";
  if (x === "kannada") return "Kannada";
  if (x === "malayalam") return "Malayalam";
  if (x === "punjabi") return "Punjabi";
  if (x === "bengali") return "Bengali";
  if (x === "marathi") return "Marathi";
  if (x === "urdu") return "Urdu";
  if (x === "japanese") return "Japanese";
  if (x === "korean") return "Korean";
  if (x === "chinese") return "Chinese";
  if (x === "french") return "French";
  if (x === "spanish") return "Spanish";
  if (x === "vietnamese") return "Vietnamese";
  return x.charAt(0).toUpperCase() + x.slice(1);
}

function audioCodecLabel(token) {
  const t = String(token || "").toLowerCase().replace(/\s+/g, " ").trim();
  if (/^dts[\s.\-]?hd[\s.\-]?ma$/.test(t)) return "DTS-HD MA";
  if (/^dts[\s.\-]?hd$/.test(t)) return "DTS-HD";
  if (/^dts[\s.:\-]?x$/.test(t)) return "DTS:X";
  if (t === "dts") return "DTS";
  if (t === "truehd") return "Dolby TrueHD";
  if (t === "atmos") return "Atmos";
  if (/^(eac3|e-ac-3|ddp\+?|dd\+|dolby digital plus)$/.test(t)) {
    return "Dolby Digital Plus (EAC3)";
  }
  if (/^(ac3|a-c-3|dd|dolby digital)$/.test(t)) return "Dolby Digital (AC3)";
  if (t === "aac") return "AAC";
  if (t === "flac") return "FLAC";
  if (/^(l?pcm)$/.test(t)) return "PCM";
  if (t === "opus") return "Opus";
  if (t === "mp3") return "MP3";
  return t ? t.toUpperCase() : "";
}

function parseAudioCodecs(segment) {
  const pattern =
    "dts[\\s.\\-]?hd[\\s.\\-]?ma|dts[\\s.\\-]?hd|dts[\\s.:\\-]?x|dts|truehd|atmos|" +
    "dolby\\s+digital\\s+plus|eac3|e-ac-3|ddp\\+?|dd\\+|dolby\\s+digital|ac3|a-c-3|" +
    "dd(?=\\s?[257]\\.\\d)|aac|flac|lpcm|pcm|opus|mp3";
  const re = new RegExp(
    "(" + pattern + ")(?![a-z])(?:[\\s.\\-]*(7\\.1|5\\.1|2\\.0|6\\.1))?",
    "gi"
  );
  const raw = [];
  let m;
  while ((m = re.exec(String(segment || "")))) {
    const label = audioCodecLabel(m[1]);
    if (!label) continue;
    raw.push({ label: label, ch: m[2] || "" });
    if (raw.length > 12) break;
  }
  const out = [];
  for (let i = 0; i < raw.length; i++) {
    const it = raw[i];
    if (it.label === "Dolby TrueHD") {
      let ch = it.ch;
      let hasAtmos = false;
      if (i + 1 < raw.length && raw[i + 1].label === "Atmos") {
        hasAtmos = true;
        if (!ch && raw[i + 1].ch) ch = raw[i + 1].ch;
        i++;
      }
      const s =
        (hasAtmos ? "Dolby TrueHD Atmos" : "Dolby TrueHD") + (ch ? " " + ch : "");
      if (out.indexOf(s) < 0) out.push(s);
      continue;
    }
    const s = it.label + (it.ch ? " " + it.ch : "");
    if (out.indexOf(s) < 0) out.push(s);
  }
  return out;
}

function extractAudioInfo(input) {
  const text = " " + String(input || "").replace(/\s+/g, " ") + " ";
  const langRe =
    /\b(hindi|english|tamil|telugu|kannada|malayalam|punjabi|bengali|marathi|urdu|japanese|korean|chinese|french|spanish|vietnamese)\b/gi;
  const matches = [];
  let m;
  while ((m = langRe.exec(text)) && matches.length < 16) {
    matches.push({
      name: canonicalAudioLang(m[1]),
      start: m.index,
      end: m.index + m[0].length,
    });
  }
  const tracks = [];
  const seen = {};
  for (let i = 0; i < matches.length && tracks.length < 4; i++) {
    const cur = matches[i];
    let segEnd =
      i + 1 < matches.length
        ? matches[i + 1].start
        : Math.min(text.length, cur.end + 90);
    if (segEnd - cur.end > 90) segEnd = cur.end + 90;
    let seg = text.slice(cur.end, segEnd);
    const cut = seg.search(/[+&|\]}\n]/);
    if (cut >= 0) seg = seg.slice(0, cut);
    const codecs = parseAudioCodecs(seg);
    let label = "";
    if (codecs.length > 0) {
      label = cur.name + ": " + codecs.join(" / ");
    } else {
      const chM = seg.match(/\b(7\.1|5\.1|2\.0|6\.1)\b/);
      if (chM) label = cur.name + " " + chM[1];
    }
    if (label && !seen[label]) {
      seen[label] = 1;
      tracks.push(label);
    }
  }
  const globalCodecs = parseAudioCodecs(text);
  if (tracks.length > 0) return tracks.join(" • ");
  const langs = [];
  for (let i = 0; i < matches.length; i++) {
    if (langs.indexOf(matches[i].name) < 0) langs.push(matches[i].name);
  }
  const dual = /dual\s*audio/i.test(text);
  const multi = /multi\s*audio/i.test(text);
  if (langs.length > 0) {
    return (
      langs.join(" + ") +
      (dual ? " (Dual Audio)" : multi ? " (Multi Audio)" : "")
    );
  }
  if (globalCodecs.length > 0) return globalCodecs.join(" • ");
  if (dual) return "Dual Audio";
  if (multi) return "Multi Audio";
  return "";
}

const K4 = (function () {
/**
 * Nothing-P • 4KHDHub — Local Stremio Addon for Aio-Stream
 *
 * Runs on-device inside QuickJS + LocalProxyHttpServer.
 * Verified chain (18/12/2026):
 *   detail page -> greenmotors.club/?id=... -> 302 greenmotors.cc/?id=...
 *   -> decode localStorage payload (atob, atob, rot13, atob, JSON, atob)
 *   -> hubcloud.mov/drive/<id> -> #download (gamerxyt.com/hubcloud.php) -> direct CDN:
 *      R2 signed URL / *.workers.dev / pixeldrain API (handles inline `var pxl` override).
 *
 * Note: Direct URLs are clean MKV files served with Range + Accept-Ranges (R2 has no ACAO,
 * worker/pixeldrain have ACAO: *). No localProxy header rewriting is required, so the
 * player streams directly from CDN with zero extra bandwidth through Aio-Stream.
 */

const SITE = "https://4khdhub.lol";
const PAGE_SIZE = 24;
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const TMDB_BASE = "https://api.tmdb.org/3";
const TMDB_BASE_FALLBACK = "https://api.themoviedb.org/3";

const manifest = {
  id: "community.4khdhub.local",
  version: "1.0.0",
  name: "Nothing-P • 4KHDHub",
  description:
    "Phim 4K/1080p từ 4KHDHub (HubCloud -> CDN trực tiếp R2/Worker/PixelDrain, chạy trên máy qua Local JS)",
  idPrefixes: ["4khdhub", "tmdb", "imdb", "tt"],
  resources: [
    "catalog",
    { name: "meta", types: ["movie", "series"], idPrefixes: ["4khdhub"] },
    {
      name: "stream",
      types: ["movie", "series"],
      idPrefixes: ["4khdhub", "tmdb", "imdb", "tt"],
    },
  ],
  types: ["movie", "series"],
  catalogs: [
    {
      type: "movie",
      id: "4khdhub_movies",
      name: "4KHDHub • Phim Lẻ",
      extra: [
        { name: "search", isRequired: false },
        { name: "skip", isRequired: false },
      ],
    },
    {
      type: "series",
      id: "4khdhub_series",
      name: "4KHDHub • Phim Bộ",
      extra: [
        { name: "search", isRequired: false },
        { name: "skip", isRequired: false },
      ],
    },
  ],
};

/* ----------------------------- common helpers ----------------------------- */

function decodeEntities(s) {
  return String(s || "")
    .replace(/&amp;/g, "&")
    .replace(/&#0*38;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ");
}

function stripTags(html) {
  return decodeEntities(
    String(html || "")
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " ")
  )
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeUrl(u) {
  let raw = decodeEntities(String(u || "").trim());
  raw = raw.replace(/%(?![0-9a-fA-F]{2})/g, "%25");
  return raw.replace(/[ \[\]{}|^`]/g, (c) => {
    if (c === " ") return "%20";
    if (c === "[") return "%5B";
    if (c === "]") return "%5D";
    if (c === "{") return "%7B";
    if (c === "}") return "%7D";
    if (c === "|") return "%7C";
    if (c === "^") return "%5E";
    if (c === "`") return "%60";
    return c;
  });
}

function resolveUrl(base, rel) {
  const s = String(rel || "").trim();
  if (/^https?:\/\//i.test(s)) return s;
  if (s.startsWith("//")) return "https:" + s;
  const m = String(base || "").match(/^(https?:\/\/[^/]+)/i);
  const origin = m ? m[1] : "";
  if (s.startsWith("/")) return origin + s;
  return origin + "/" + s.replace(/^\.?\//, "");
}

function normTitle(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function pad2(n) {
  const s = String(n);
  return s.length < 2 ? "0" + s : s;
}

async function fetchText(url, opts) {
  opts = opts || {};
  const headers = {
    "User-Agent": UA,
    Accept: opts.accept || "text/html,application/xhtml+xml,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
  };
  if (opts.referer) headers.Referer = opts.referer;
  if (opts.headers) {
    const keys = Object.keys(opts.headers);
    for (let i = 0; i < keys.length; i++) headers[keys[i]] = opts.headers[keys[i]];
  }
  try {
    const r = await fetch(normalizeUrl(url), { headers: headers, redirect: "follow" });
    let text = "";
    try {
      text = await r.text();
    } catch (_) {
      text = "";
    }
    return { ok: !!r.ok, status: r.status || 0, url: r.url || url, text: text };
  } catch (e) {
    return { ok: false, status: 0, url: url, text: "" };
  }
}

/* --------------------------- quality & media utils -------------------------- */

function qualityInfo(text) {
  const t = String(text || "");
  let res = 0;
  let label = "";
  const m = t.match(/(2160p|4k|1080p|720p|480p|360p)/i);
  if (m) {
    const x = m[1].toLowerCase();
    if (x === "4k" || x === "2160p") {
      res = 2160;
      label = "2160p 4K";
    } else {
      res = parseInt(x, 10) || 0;
      label = x;
    }
  }
  const tags = [];
  if (/remux/i.test(t)) tags.push("REMUX");
  if (/web-?dl/i.test(t)) tags.push("WEB-DL");
  else if (/bluray|blu-ray/i.test(t)) tags.push("BluRay");
  if (/hevc|h\.?265|x265/i.test(t)) tags.push("HEVC");
  else if (/h\.?264|x264/i.test(t)) tags.push("H264");
  if (/\bhdr10?\b/i.test(t)) tags.push("HDR");
  if (/\b(dv|dolby\s*vision)\b/i.test(t)) tags.push("DV");
  const sm = t.match(/(\d+(?:\.\d+)?\s*(?:gb|mb|tb))/i);
  return {
    res: res,
    label: label,
    tags: tags.slice(0, 5),
    size: sm ? sm[1].replace(/\s+/g, " ").toUpperCase() : "",
  };
}

function qualityRank(text) {
  return qualityInfo(text).res || 0;
}

function qualityDisplay(q) {
  const parts = [];
  if (q.label) parts.push(q.label);
  for (let i = 0; i < q.tags.length; i++) {
    if (q.tags[i] !== q.label && parts.indexOf(q.tags[i]) < 0) parts.push(q.tags[i]);
  }
  if (q.size) parts.push(q.size);
  return parts.join(" • ");
}

function formatBytes(n) {
  const num = Number(n);
  if (!num || num <= 0 || !isFinite(num)) return "";
  if (num >= 1073741824) return (num / 1073741824).toFixed(2) + " GB";
  if (num >= 1048576) return (num / 1048576).toFixed(1) + " MB";
  return Math.round(num / 1024) + " KB";
}

function rot13(s) {
  return String(s).replace(/[A-Za-z]/g, (c) => {
    const b = c <= "Z" ? 65 : 97;
    return String.fromCharCode(((c.charCodeAt(0) - b + 13) % 26) + b);
  });
}

/* --------------------------- 4KHDHub HTML parsing --------------------------- */

function parseCards(html) {
  const out = [];
  const re = /<a\s+href="([^"]+)"\s+class="movie-card"[^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(html))) {
    const href = decodeEntities(m[1]);
    const inner = m[2];
    const slug = href.replace(/^\/+|\/+$/g, "").split("?")[0];
    if (!slug || slug.indexOf("/") >= 0) continue;
    const imgM = inner.match(/<img[^>]+src="([^"]+)"/i);
    const titleM = inner.match(/<h3 class="movie-card-title">([\s\S]*?)<\/h3>/i);
    const metaM = inner.match(/<p class="movie-card-meta">([\s\S]*?)<\/p>/i);
    const formats = [];
    const fre = /<span class="movie-card-format">([\s\S]*?)<\/span>/gi;
    let fm;
    while ((fm = fre.exec(inner))) formats.push(stripTags(fm[1]));
    const metaText = metaM ? stripTags(metaM[1]) : "";
    const yearM = metaText.match(/(?:19|20)\d{2}/);
    const isSeries =
      /-series-\d+$/i.test(slug) ||
      formats.some((f) => /^series$/i.test(f) || /^tv/i.test(f));
    out.push({
      slug: slug,
      title: titleM ? stripTags(titleM[1]) : slug.replace(/-/g, " "),
      year: yearM ? yearM[0] : "",
      poster: imgM ? decodeEntities(imgM[1]) : "",
      isSeries: isSeries,
      metaText: metaText,
    });
  }
  return out;
}

function cardToMeta(card, type) {
  const isSeries = type === "series" || type === "tv";
  return {
    id: "4khub:4kh:" + card.slug,
    type: isSeries ? "series" : "movie",
    name: card.title,
    poster: card.poster,
    posterShape: "poster",
    releaseInfo: card.year || "",
    description: "",
  };
}

function parseDetailHead(html, slug) {
  const titleM = html.match(/<title>([\s\S]*?)<\/title>/i);
  let raw = titleM ? stripTags(titleM[1]) : "";
  raw = raw.replace(/\s*-\s*4K-HDHub\s*$/i, "").trim();
  let year = "";
  const ym = raw.match(/\((\d{4})\)/);
  if (ym) year = ym[1];
  let name = raw.replace(/\s*\((\d{4})\)\s*$/, "").trim() || raw || slug.replace(/-/g, " ");
  if (!year) {
    const ry = html.match(/Release:\s*<\/span>\s*<span[^>]*>([\s\S]*?)<\/span>/i);
    if (ry) {
      const y2 = stripTags(ry[1]).match(/(?:19|20)\d{2}/);
      if (y2) year = y2[0];
    }
  }
  let poster = "";
  const pi =
    html.match(/<meta[^>]+(?:property|name)=["']og:image["'][^>]*content="([^"]+)"/i) ||
    html.match(/<meta[^>]+content="([^"]+)"[^>]*(?:property|name)=["']og:image["']/i);
  if (pi) poster = decodeEntities(pi[1]);
  let description = "";
  const dm =
    html.match(/<meta[^>]+name=["']description["'][^>]*content="([^"]*)"/i) ||
    html.match(/<meta[^>]+property=["']og:description["'][^>]*content="([^"]*)"/i);
  if (dm) description = decodeEntities(dm[1]);
  return { name: name, year: year, poster: poster, description: description };
}

function parseDownloadItems(html) {
  const chunks = html.split(/<div class="download-item/).slice(1);
  const items = [];
  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i].split(/<div class="download-item/)[0];
    const headerM = chunk.match(/class="download-header[^"]*"[^>]*>([\s\S]*?)<svg/i);
    const headerHtml = headerM ? headerM[1] : "";
    const titleHtml = headerHtml.split(/<br\s*\/?>/i)[0] || "";
    const title = stripTags(titleHtml);
    const badges = [];
    const bre = /<span class="badge"[^>]*>([\s\S]*?)<\/span>/gi;
    let bm;
    while ((bm = bre.exec(headerHtml))) badges.push(stripTags(bm[1]));
    const fileTitleM = chunk.match(/<div class="file-title">([\s\S]*?)<\/div>/i);
    const links = [];
    const are = /<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
    let am;
    while ((am = are.exec(chunk))) {
      const href = decodeEntities(am[1]);
      const label = stripTags(am[2]);
      let kind = "";
      if (/HubCloud/i.test(label)) kind = "hubcloud";
      else if (/HubDrive/i.test(label)) kind = "hubdrive";
      if (kind || /greenmotors/i.test(href)) {
        links.push({ href: href, label: label, kind: kind || "other" });
      }
    }
    if (title || links.length) {
      items.push({
        title: title,
        badges: badges,
        fileTitle: fileTitleM ? stripTags(fileTitleM[1]) : "",
        links: links,
      });
    }
  }
  return items;
}

function parseEpisodes(html) {
  const start = html.search(/id="episodes"/i);
  if (start < 0) return [];
  let section = html.slice(start);
  const nextTab = section.slice(20).search(/class="series-tab-content/i);
  if (nextTab >= 0) section = section.slice(0, nextTab + 20);
  const groups = section.split(/<div class="season-item episode-item/).slice(1);
  const out = [];
  for (let gi = 0; gi < groups.length; gi++) {
    const g = groups[gi];
    const titleM = g.match(/<h3 class="episode-title">([\s\S]*?)<\/h3>/i);
    const groupTitle = titleM ? stripTags(titleM[1]) : "";
    const eps = g.split(/<div class="episode-download-item/).slice(1);
    for (let ei = 0; ei < eps.length; ei++) {
      const ep = eps[ei].split(/<div class="episode-download-item/)[0];
      const fileM = ep.match(/<div class="episode-file-title">([\s\S]*?)<\/div>/i);
      const fileTitle = fileM ? stripTags(fileM[1]) : "";
      const psaM = ep.match(/<span class="badge-psa">([\s\S]*?)<\/span>/i);
      const psa = psaM ? stripTags(psaM[1]) : "";
      const sizeM = ep.match(/<span class="badge-size">([\s\S]*?)<\/span>/i);
      const size = sizeM ? stripTags(sizeM[1]) : "";
      let season = 0;
      let episode = 0;
      const seM = (fileTitle + " " + groupTitle).match(/S(\d{1,2})\s*E(\d{1,3})/i);
      if (seM) {
        season = parseInt(seM[1], 10) || 0;
        episode = parseInt(seM[2], 10) || 0;
      } else {
        const sM = groupTitle.match(/S(\d{1,2})/i);
        const eM = psa.match(/(\d{1,3})/);
        if (sM) season = parseInt(sM[1], 10) || 0;
        if (eM) episode = parseInt(eM[1], 10) || 0;
      }
      const links = [];
      const are = /<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
      let am;
      while ((am = are.exec(ep))) {
        const href = decodeEntities(am[1]);
        const label = stripTags(am[2]);
        let kind = "";
        if (/HubCloud/i.test(label)) kind = "hubcloud";
        else if (/HubDrive/i.test(label)) kind = "hubdrive";
        if (kind || /greenmotors/i.test(href)) {
          links.push({ href: href, label: label, kind: kind || "other" });
        }
      }
      out.push({
        groupTitle: groupTitle,
        fileTitle: fileTitle,
        psa: psa,
        size: size,
        season: season,
        episode: episode,
        links: links,
      });
    }
  }
  return out;
}

/* ------------------------- HubCloud / direct resolution ------------------------- */

function decodeGreenmotorsPayload(b64) {
  const step1 = atob(String(b64 || "").replace(/\s+/g, ""));
  const step2 = atob(step1);
  const step3 = rot13(step2);
  const json = JSON.parse(atob(step3));
  return atob(json.o);
}

function extractDirectLinks(html) {
  const seen = {};
  const out = [];
  const pxlM = html.match(/var\s+pxl\s*=\s*["']([^"']+)["']/i);
  const pxlOverride = pxlM ? decodeEntities(pxlM[1]) : "";
  const are = /<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = are.exec(html))) {
    let href = decodeEntities(m[1]);
    const label = stripTags(m[2]);
    if (!/^https?:\/\//i.test(href)) continue;
    if (/pixeldrain\./i.test(href) && pxlOverride) href = pxlOverride;
    let kind = "";
    let size = "";
    const sz = label.match(/(\d+(?:\.\d+)?\s*(?:GB|MB|TB))/i);
    if (sz) size = sz[1].replace(/\s+/g, " ").toUpperCase();
    if (/r2\.cloudflarestorage\.com/i.test(href)) kind = "r2";
    else if (/workers\.dev/i.test(href)) kind = "workers";
    else if (/cloudpaglu/i.test(href)) kind = "cloudpaglu";
    else if (/instadl/i.test(href)) kind = "instadl";
    else if (/pixeldrain\./i.test(href)) {
      const pm = href.match(/pixeldrain\.[a-z]+\/(?:u|api\/file)\/([A-Za-z0-9]+)/i);
      if (pm) {
        href = "https://pixeldrain.dev/api/file/" + pm[1];
        kind = "pixeldrain";
      }
    }
    if (!kind) continue;
    if (seen[href]) continue;
    seen[href] = 1;
    out.push({ href: href, label: label, kind: kind, size: size });
  }
  return out;
}

function candidatePriority(kind) {
  if (kind === "r2") return 1;
  if (kind === "pixeldrain") return 2;
  if (kind === "cloudpaglu") return 3;
  if (kind === "workers") return 4;
  if (kind === "instadl") return 5;
  return 9;
}

function orderDirects(list) {
  const arr = (list || []).slice();
  arr.sort((a, b) => candidatePriority(a.kind) - candidatePriority(b.kind));
  return arr;
}

function serverLabel(kind) {
  if (kind === "r2") return "HubCloud R2 CDN";
  if (kind === "workers") return "HubCloud Worker CDN";
  if (kind === "pixeldrain") return "HubCloud PixelDrain";
  if (kind === "cloudpaglu") return "GDFlix Quick CDN";
  if (kind === "instadl") return "GDFlix Cloud";
  return "CDN";
}

async function resolveHubChain(gmUrl) {
  const gm = await fetchText(gmUrl, { referer: SITE + "/" });
  if (!gm.ok || !gm.text) return { direct: [] };
  const m = gm.text.match(/s\(\s*['"]o['"]\s*,\s*['"]([^'"]+)['"]/);
  if (!m) return { direct: [] };
  let dest = "";
  try {
    dest = decodeGreenmotorsPayload(m[1]);
  } catch (_) {
    return { direct: [] };
  }
  if (!/hubcloud\./i.test(dest)) return { direct: [], dest: dest };
  const hc = await fetchText(dest, { referer: SITE + "/" });
  if (!hc.ok || !hc.text) return { direct: [], dest: dest };
  const titleM = hc.text.match(/<title>([\s\S]*?)<\/title>/i);
  const fileTitle = titleM ? stripTags(titleM[1]) : "";
  const dm =
    hc.text.match(/<a[^>]*id=["']download["'][^>]*href=["']([^"']+)["']/i) ||
    hc.text.match(/<a[^>]*href=["']([^"']+)["'][^>]*id=["']download["']/i);
  if (!dm) return { direct: [], dest: dest, fileTitle: fileTitle };
  const gxUrl = decodeEntities(dm[1]);
  const gx = await fetchText(gxUrl, { referer: dest });
  return {
    dest: dest,
    fileTitle: fileTitle,
    direct: extractDirectLinks(gx.text || ""),
    gxStatus: gx.status,
  };
}

async function probeDirect(url, kind) {
  const u = normalizeUrl(url);
  const k = String(kind || "").toLowerCase();
  const ctOk = (ct) =>
    /video\/(matroska|x-matroska|mp4|webm|quicktime|mp2t)|matroska|octet-stream/.test(ct);

  // Workers/GDFlix and PixelDrain support HEAD: fast liveness + quota check without
  // downloading a probe body. A quota-exceeded worker returns 403 even when a cached
  // small GET range may still answer 206.
  if (k === "workers" || k === "pixeldrain") {
    try {
      const h = await fetch(u, {
        method: "HEAD",
        headers: { "User-Agent": UA },
        redirect: "follow",
      });
      const hct = String(h.headers.get("content-type") || "").toLowerCase();
      if (h.ok && (h.status === 200 || h.status === 206) && ctOk(hct)) {
        return {
          url: url,
          finalUrl: h.url || url,
          status: h.status,
          kind: "mkv",
          ct: hct,
          range: String(h.headers.get("content-range") || ""),
          acao: String(h.headers.get("access-control-allow-origin") || ""),
        };
      }
      if (h.status && h.status !== 405 && h.status !== 501 && h.status !== 0) {
        return null;
      }
    } catch (_) {}
  }

  try {
    const useTail = k === "workers";
    const r = await fetch(u, {
      headers: {
        "User-Agent": UA,
        Range: useTail ? "bytes=1048576-1114111" : "bytes=0-65535",
      },
      redirect: "follow",
    });
    if (!r.ok || (r.status !== 200 && r.status !== 206)) return null;
    const buf = await r.arrayBuffer();
    const b = new Uint8Array(buf);
    const ct = String(r.headers.get("content-type") || "").toLowerCase();
    const range = String(r.headers.get("content-range") || "");
    if (useTail) {
      if (r.status !== 206 || b.length < 32768) return null;
      if (!ctOk(ct) && !(b.length >= 65536 && range)) return null;
      return {
        url: url,
        finalUrl: r.url || url,
        status: r.status,
        kind: "video",
        ct: ct,
        range: range,
        acao: String(r.headers.get("access-control-allow-origin") || ""),
      };
    }
    if (b.length < 12) return null;
    const m0 = b[0];
    const m1 = b[1];
    const m2 = b[2];
    const m3 = b[3];
    let videoKind = "";
    if (m0 === 0x1a && m1 === 0x45 && m2 === 0xdf && m3 === 0xa3) videoKind = "mkv";
    else if (m0 === 0x47 && b.length > 376 && b[188] === 0x47) videoKind = "ts";
    else if (
      b.length > 7 &&
      ((b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) ||
        (b[4] === 0x73 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) ||
        (b[4] === 0x6d && b[5] === 0x6f && b[6] === 0x6f && b[7] === 0x66))
    ) {
      videoKind = "mp4";
    } else if (/video\/(matroska|x-matroska|mp4|webm|quicktime)/.test(ct)) {
      videoKind = "video";
    } else {
      return null;
    }
    return {
      url: url,
      finalUrl: r.url || url,
      status: r.status,
      kind: videoKind,
      ct: ct,
      range: range,
      acao: String(r.headers.get("access-control-allow-origin") || ""),
    };
  } catch (_) {
    return null;
  }
}

/* --------------------------- TMDB / IMDb resolution --------------------------- */

async function tmdbGet(path, env) {
  const keys = [];
  if (env && env.tmdbPrimaryKey) keys.push(env.tmdbPrimaryKey);
  if (env && env.tmdbFallbackKey && env.tmdbFallbackKey !== keys[0]) {
    keys.push(env.tmdbFallbackKey);
  }
  const bases = [TMDB_BASE, TMDB_BASE_FALLBACK];
  for (let i = 0; i < keys.length; i++) {
    for (let b = 0; b < bases.length; b++) {
      const url =
        bases[b] +
        path +
        (path.indexOf("?") >= 0 ? "&" : "?") +
        "api_key=" +
        encodeURIComponent(keys[i]);
      try {
        const r = await fetchText(url, { accept: "application/json" });
        if (r.ok && r.text) {
          try {
            const j = JSON.parse(r.text);
            if (j) return j;
          } catch (_) {}
        }
      } catch (_) {}
    }
  }
  return null;
}

async function resolveExternalId(isSeries, id, env) {
  const parts = String(id || "").split(":");
  const prefix = (parts[0] || "").toLowerCase();
  const titles = [];
  let year = "";
  let season = 1;
  let episode = 1;

  if (prefix === "tmdb") {
    const tmdbId = parseInt(parts[1] || "", 10);
    if (isSeries) {
      season = parseInt(parts[2] || "1", 10) || 1;
      episode = parseInt(parts[3] || "1", 10) || 1;
    }
    if (tmdbId) {
      const j = await tmdbGet((isSeries ? "/tv/" : "/movie/") + tmdbId, env);
      if (j) {
        const a = isSeries ? j.name || j.original_name : j.title || j.original_title;
        const b = isSeries ? j.original_name : j.original_title;
        if (a) titles.push(a);
        if (b && titles.indexOf(b) < 0) titles.push(b);
        year = String(j.release_date || j.first_air_date || "").slice(0, 4);
      }
    }
  } else if (prefix === "imdb" || /^tt\d+$/i.test(prefix)) {
    const imdbId = prefix === "imdb" ? parts[1] || "" : parts[0];
    if (isSeries) {
      if (prefix === "imdb") {
        season = parseInt(parts[2] || "1", 10) || 1;
        episode = parseInt(parts[3] || "1", 10) || 1;
      } else {
        season = parseInt(parts[1] || "1", 10) || 1;
        episode = parseInt(parts[2] || "1", 10) || 1;
      }
    }
    if (imdbId) {
      const found = await tmdbGet(
        "/find/" + encodeURIComponent(imdbId) + "?external_source=imdb_id",
        env
      );
      if (found) {
        const arr = isSeries ? found.tv_results : found.movie_results;
        if (arr && arr.length) {
          const it = arr[0];
          const a = isSeries ? it.name || it.original_name : it.title || it.original_title;
          const b = isSeries ? it.original_name : it.original_title;
          if (a) titles.push(a);
          if (b && titles.indexOf(b) < 0) titles.push(b);
          year = String(it.first_air_date || it.release_date || "").slice(0, 4);
        }
      }
      if (titles.length === 0) {
        const cm = await fetchText(
          "https://v3-cinemeta.strem.io/meta/" + (isSeries ? "series" : "movie") + "/" + imdbId + ".json",
          { accept: "application/json" }
        );
        if (cm.ok && cm.text) {
          try {
            const m = JSON.parse(cm.text).meta || {};
            if (m.name) titles.push(m.name);
            year = String(m.releaseInfo || m.year || "").slice(0, 4);
          } catch (_) {}
        }
      }
    }
  }
  return { titles: titles, year: year, season: season, episode: episode };
}

async function searchCardForTarget(titleList, year, isSeries) {
  let cards = [];
  for (let qi = 0; qi < titleList.length; qi++) {
    const q = titleList[qi];
    if (!q) continue;
    const r = await fetchText(SITE + "/?s=" + encodeURIComponent(q), { referer: SITE + "/" });
    if (!r.ok || !r.text) continue;
    cards = parseCards(r.text).filter((c) => (isSeries ? c.isSeries : !c.isSeries));
    if (cards.length > 0) break;
  }
  if (cards.length === 0) return null;
  let best = null;
  let bestScore = -1;
  for (let i = 0; i < cards.length; i++) {
    const c = cards[i];
    const cn = normTitle(c.title);
    let score = 0;
    for (let ti = 0; ti < titleList.length; ti++) {
      const nt = normTitle(titleList[ti]);
      if (!nt) continue;
      let s = 0;
      if (cn === nt) s = 100;
      else if (cn.indexOf(nt) >= 0 || nt.indexOf(cn) >= 0) s = 60;
      else {
        const a = nt.split(" ");
        const b = cn.split(" ");
        let hits = 0;
        let total = 0;
        for (let k = 0; k < a.length; k++) {
          if (a[k].length > 2) {
            total++;
            if (b.indexOf(a[k]) >= 0) hits++;
          }
        }
        s = total > 0 ? Math.round((40 * hits) / total) : 0;
      }
      if (s > score) score = s;
    }
    if (year && c.year && String(c.year) === String(year)) score += 30;
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }
  if (!best || bestScore < 30) return null;
  return best;
}

/* --------------------------------- handlers --------------------------------- */

async function handleCatalog({ type, extra, env }) {
  try {
    const isSeries = type === "series" || type === "tv";
    const search = String((extra && extra.search) || "").trim();
    const skip = Math.max(0, parseInt((extra && extra.skip) || "0", 10) || 0);
    let res;
    if (search) {
      res = await fetchText(SITE + "/?s=" + encodeURIComponent(search), { referer: SITE + "/" });
    } else {
      const page = Math.floor(skip / PAGE_SIZE) + 1;
      const url = page <= 1 ? SITE + "/" : SITE + "/page/" + page + "/";
      res = await fetchText(url, { referer: SITE + "/" });
    }
    if (!res.ok || !res.text) return { metas: [] };
    const cards = parseCards(res.text).filter((c) => (isSeries ? c.isSeries : !c.isSeries));
    const offset = search ? 0 : skip % PAGE_SIZE;
    return {
      metas: cards.slice(offset, offset + PAGE_SIZE).map((c) => cardToMeta(c, type)),
    };
  } catch (_) {
    return { metas: [] };
  }
}

async function handleMeta({ type, id, env }) {
  try {
    const isSeries = type === "series" || type === "tv";
    const stremioType = isSeries ? "series" : "movie";
    const parts = String(id || "").split(":");
    const slug = String(parts[1] || parts[0] || "").trim();
    if (!slug) return { meta: null };
    const pageUrl = SITE + "/" + slug + "/";
    const r = await fetchText(pageUrl, { referer: SITE + "/" });
    const head = parseDetailHead(r.text || "", slug);
    const meta = {
      id: "4khub:4kh:" + slug,
      type: stremioType,
      name: head.name,
      poster: head.poster,
      background: head.poster,
      description: head.description,
      releaseInfo: head.year || "",
      genres: [],
    };
    if (isSeries) {
      const eps = parseEpisodes(r.text || "");
      const seen = {};
      const videos = [];
      for (let i = 0; i < eps.length; i++) {
        const e = eps[i];
        if (!e.season || !e.episode) continue;
        const key = e.season + ":" + e.episode;
        if (seen[key]) continue;
        seen[key] = 1;
        videos.push({
          id: "4khub:4kh:" + slug + ":" + e.season + ":" + e.episode,
          title: "S" + pad2(e.season) + "E" + pad2(e.episode),
          season: e.season,
          episode: e.episode,
          overview: "",
        });
      }
      videos.sort((a, b) => a.season - b.season || a.episode - b.episode);
      meta.videos = videos;
    }
    return { meta: meta };
  } catch (_) {
    return { meta: null };
  }
}

async function handleStream({ type, id, env, deadlineAt }) {
  try {
    const startedAt = Date.now();
    const isSeries = type === "series" || type === "tv";
    const rawParts = String(id || "").split(":");
    const prefix = (rawParts[0] || "").toLowerCase();
    let slug = "";
    let season = 1;
    let episode = 1;
    let titleList = [];
    let year = "";

    if (prefix === "4khdhub") {
      slug = String(rawParts[1] || "").trim();
      if (isSeries) {
        season = parseInt(rawParts[2] || "1", 10) || 1;
        episode = parseInt(rawParts[3] || "1", 10) || 1;
      }
    } else {
      const ext = await resolveExternalId(isSeries, id, env);
      titleList = ext.titles || [];
      year = ext.year || "";
      season = ext.season || 1;
      episode = ext.episode || 1;
      if (titleList.length === 0) return { streams: [] };
      const card = await searchCardForTarget(titleList, year, isSeries);
      if (!card) return { streams: [] };
      slug = card.slug;
      titleList.push(card.title);
    }
    if (!slug) return { streams: [] };

    const pageUrl = SITE + "/" + slug + "/";
    const det = await fetchText(pageUrl, { referer: SITE + "/" });
    if (!det.ok || !det.text) return { streams: [] };
    const head = parseDetailHead(det.text, slug);

    // Collect download sources (quality-ordered later)
    let sources = [];
    if (isSeries) {
      const eps = parseEpisodes(det.text);
      const matches = eps.filter(
        (e) =>
          e.season === season &&
          e.episode === episode &&
          e.links.some((l) => l.kind === "hubcloud")
      );
      for (let i = 0; i < matches.length; i++) {
        const e = matches[i];
        const hc = e.links.find((l) => l.kind === "hubcloud");
        if (!hc) continue;
        sources.push({
          gmUrl: hc.href,
          qualityText: e.groupTitle + " " + e.fileTitle,
          label: e.groupTitle || "HD",
          sizeHint: e.size || "",
        });
      }
    } else {
      const items = parseDownloadItems(det.text).filter((it) =>
        it.links.some((l) => l.kind === "hubcloud")
      );
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        const hc = it.links.find((l) => l.kind === "hubcloud");
        if (!hc) continue;
        sources.push({
          gmUrl: hc.href,
          qualityText: it.title + " " + it.badges.join(" ") + " " + it.fileTitle,
          label: it.title || "HD",
          sizeHint: it.badges.join(" "),
        });
      }
    }
    if (sources.length === 0) return { streams: [] };

    // Deduplicate page entries that point to the same chain, then keep only 4K/1080p.
    const seenGm = {};
    const uniqueSources = [];
    for (let i = 0; i < sources.length; i++) {
      if (!sources[i].gmUrl || seenGm[sources[i].gmUrl]) continue;
      seenGm[sources[i].gmUrl] = 1;
      uniqueSources.push(sources[i]);
    }
    sources = uniqueSources;
    for (let i = 0; i < sources.length; i++) {
      sources[i]._rank = qualityRank(sources[i].qualityText);
      sources[i]._q = qualityInfo(sources[i].qualityText);
    }
    sources.sort((a, b) => b._rank - a._rank);
    // Only 4K (2160p) and 1080p variants (skip 720p/480p/360p)
    sources = sources.filter(
      (s) => s._q && (s._q.res === 2160 || s._q.res === 1080)
    );

    const streams = [];
    const seenUrl = {};
    const seenCandidate = {};
    const emittedSource = {};
    const candidates = [];
    const hasQ = { 2160: false, 1080: false };
    const cover = { 2160: false, 1080: false };
    const epTag = isSeries ? " • S" + pad2(season) + "E" + pad2(episode) : "";
    const deadline = deadlineAt || startedAt + 19000;

    const emit = function (d, q, audioInfo) {
      if (!d || !d.href || seenUrl[d.href]) return false;
      if (d.size && !q.size) q.size = d.size;
      const qLabel = qualityDisplay(q) || "HD";
      const titleLines = [
        head.name + (head.year ? " (" + head.year + ")" : "") + epTag,
        "4KHDHub • " + serverLabel(d.kind) + " • " + qLabel,
      ];
      streams.push({
        name:
          "Nothing-P • 4KHDHub\n" +
          (q.label || "HD") +
          (d.kind === "r2" ? " ⚡" : ""),
        title: titleLines.join("\n"),
        url: normalizeUrl(d.href),
        audio: audioInfo,
        behaviorHints: {
          notWebReady: true,
          bingeGroup:
            "4kh-" +
            slug +
            "-" +
            (q.label || "hd") +
            (isSeries ? "-s" + pad2(season) : ""),
        },
      });
      seenUrl[d.href] = 1;
      if (q.res === 2160) {
        hasQ[2160] = true;
        cover[2160] = true;
      }
      if (q.res === 1080) {
        hasQ[1080] = true;
        cover[1080] = true;
      }
      return true;
    };

    // Interleave 4K and 1080p chains (highest rank first within each quality) so
    // both qualities show up early and chain resolution can stop as soon as they do.
    const s4k = sources
      .filter((s) => s._q && s._q.res === 2160)
      .sort((a, b) => (b._rank || 0) - (a._rank || 0));
    const s1080 = sources
      .filter((s) => s._q && s._q.res === 1080)
      .sort((a, b) => (b._rank || 0) - (a._rank || 0));
    const chainOrder = [];
    const maxLen = Math.max(s4k.length, s1080.length);
    for (let i = 0; i < maxLen; i++) {
      if (s4k[i]) chainOrder.push(s4k[i]);
      if (s1080[i]) chainOrder.push(s1080[i]);
    }

    // Phase 1: resolve chains sequentially (QuickJS fetch is synchronous). R2 signed
    // URLs are trusted (freshly minted + verified 206 + magic 1a45dfa3) and emitted
    // immediately; other mirrors are queued so slow quota-dead workers do not block
    // PixelDrain/CloudPaglu mirrors that appear later in the list.
    const chainDeadline = Math.min(deadline - 5500, Date.now() + 7000);
    const maxChains = 8;
    for (let i = 0; i < chainOrder.length && i < maxChains; i++) {
      if (streams.length >= 6 || candidates.length >= 6) break;
      // Stop once both qualities are verified as direct streams, or once we have
      // enough queued mirrors for both qualities to probe.
      if (hasQ[2160] && hasQ[1080]) break;
      if (cover[2160] && cover[1080] && candidates.length >= 5) break;
      if (Date.now() > deadline - 3500) break;
      if (Date.now() > chainDeadline && (streams.length > 0 || candidates.length > 0)) break;
      const s = chainOrder[i];
      let chain = null;
      try {
        chain = await resolveHubChain(s.gmUrl);
      } catch (_) {
        chain = null;
      }
      if (!chain) continue;
      const ordered = orderDirects(chain.direct || []);
      if (ordered.length === 0) continue;

      const qText = s.qualityText + " " + (chain.fileTitle || "");
      const q = qualityInfo(qText);
      if (q.res !== 2160 && q.res !== 1080) continue;
      if (s.sizeHint && !q.size) {
        const sz = String(s.sizeHint).match(/(\d+(?:\.\d+)?\s*(?:GB|MB|TB))/i);
        if (sz) q.size = sz[1].replace(/\s+/g, " ").toUpperCase();
      }
      const audioInfo = extractAudioInfo(
        qText + " " + (s.sizeHint || "") + " " + (head.name || "")
      );

      const r2 = ordered.find((d) => d.kind === "r2");
      if (r2) {
        if (emit(r2, q, audioInfo)) emittedSource[s.gmUrl] = 1;
        continue;
      }
      for (let j = 0; j < ordered.length && j < 3; j++) {
        const d = ordered[j];
        if (seenUrl[d.href] || seenCandidate[d.href]) continue;
        seenCandidate[d.href] = 1;
        candidates.push({ d: d, sourceIndex: s.gmUrl, q: q, audioInfo: audioInfo });
      }
      if (q.res === 2160) cover[2160] = true;
      if (q.res === 1080) cover[1080] = true;
    }

    // Phase 2: verify queued mirrors. Non-worker mirrors first (PixelDrain/CloudPaglu),
    // then 1080p workers before heavy 4K workers, highest resolution first in each group.
    candidates.sort((a, b) => {
      const aw = a.d.kind === "workers" ? 1 : 0;
      const bw = b.d.kind === "workers" ? 1 : 0;
      if (aw !== bw) return aw - bw;
      const a1080 = a.q && a.q.res === 1080 ? 0 : 1;
      const b1080 = b.q && b.q.res === 1080 ? 0 : 1;
      if (a1080 !== b1080) return a1080 - b1080;
      const ar = (a.q && a.q.res) || 0;
      const br = (b.q && b.q.res) || 0;
      if (ar !== br) return br - ar;
      return candidatePriority(a.d.kind) - candidatePriority(b.d.kind);
    });
    const probeDeadline = deadline - 2000;
    let failedAfterHit = 0;
    let workerFails = 0;
    let workerProbes = 0;
    const maxWorkerProbes = 4;
    for (let ci = 0; ci < candidates.length; ci++) {
      if (Date.now() > probeDeadline) break;
      if (streams.length >= 4 && hasQ[2160] && hasQ[1080]) break;
      if (streams.length >= 5) break;
      if (streams.length >= 2 && hasQ[2160] && hasQ[1080]) break;
      if (streams.length > 0 && failedAfterHit >= (streams.length >= 2 ? 1 : 2)) break;
      if (streams.length === 0 && workerFails >= 3) break;
      const c = candidates[ci];
      if (emittedSource[c.sourceIndex]) continue;
      if (seenUrl[c.d.href]) continue;
      const isWorker = c.d.kind === "workers";
      if (isWorker) {
        // Worker mirrors share quota; probing more than a few dead ones just burns time.
        if (workerProbes >= maxWorkerProbes) continue;
        workerProbes++;
      }
      let media = null;
      try {
        media = await probeDirect(c.d.href, c.d.kind);
      } catch (_) {
        media = null;
      }
      if (!media) {
        if (isWorker) workerFails++;
        if (streams.length > 0) failedAfterHit++;
        continue;
      }
      if (emit(c.d, c.q, c.audioInfo)) {
        emittedSource[c.sourceIndex] = 1;
        failedAfterHit = 0;
        workerFails = 0;
      }
    }
    return { streams: streams.slice(0, 12) };
  } catch (_) {
    return { streams: [] };
  }
}
  return {
    manifest,
    handleCatalog,
    handleMeta,
    handleStream,
    resolveExternalId,
    searchCardForTarget,
  };
})();

const H4 = (function () {
/**
 * Nothing-P • HDHub4u — Local Stremio Addon for Aio-Stream
 *
 * Runs on-device inside QuickJS + LocalProxyHttpServer.
 * Verified chain (18/12/2026):
 *   Detail page -> /download-prepare?url=<double-encoded>
 *     - Movie: url = fastdlserver.site/?id=...&type=file
 *              -> 302 gdflix.dev/file/<slug> -> 302 new*.gdflix.io/file/<slug>
 *              -> /cloud/<ts>/<slug> -> direct CDN (workers.dev / cloudpaglu.site)
 *     - Series: url = hubcloud.mov/drive/<id>
 *              -> #download (gamerxyt.com/hubcloud.php) -> direct CDN / pixeldrain API
 *
 * Direct URLs are clean MKV files (Range + Accept-Ranges, ACAO: * on worker/cloudpaglu).
 * No headers are required, so no localProxy rewrite is needed.
 */

const SITE = "https://hdhub4u.motorcycles";
const PAGE_SIZE = 24;
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const TMDB_BASE = "https://api.tmdb.org/3";
const TMDB_BASE_FALLBACK = "https://api.themoviedb.org/3";

const manifest = {
  id: "community.hdhub4u.local",
  version: "1.0.0",
  name: "Nothing-P • HDHub4u",
  description:
    "Phim 4K/1080p từ HDHub4u (HubCloud / GDFlix -> CDN trực tiếp Worker/CloudPaglu/PixelDrain, chạy trên máy qua Local JS)",
  idPrefixes: ["hdhub4u", "tmdb", "imdb", "tt"],
  resources: [
    "catalog",
    { name: "meta", types: ["movie", "series"], idPrefixes: ["hdhub4u"] },
    {
      name: "stream",
      types: ["movie", "series"],
      idPrefixes: ["hdhub4u", "tmdb", "imdb", "tt"],
    },
  ],
  types: ["movie", "series"],
  catalogs: [
    {
      type: "movie",
      id: "hdhub4u_movies",
      name: "HDHub4u • Phim Lẻ",
      extra: [
        { name: "search", isRequired: false },
        { name: "skip", isRequired: false },
      ],
    },
    {
      type: "series",
      id: "hdhub4u_series",
      name: "HDHub4u • Phim Bộ",
      extra: [
        { name: "search", isRequired: false },
        { name: "skip", isRequired: false },
      ],
    },
  ],
};

/* ----------------------------- common helpers ----------------------------- */

function decodeEntities(s) {
  return String(s || "")
    .replace(/&#x([0-9a-fA-F]+);/g, function (_, h) {
      return String.fromCharCode(parseInt(h, 16));
    })
    .replace(/&#(\d+);/g, function (_, d) {
      return String.fromCharCode(parseInt(d, 10));
    })
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#0*39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ");
}

function fixMojibake(s) {
  return String(s || "")
    .replace(/ΓÇÖ/g, "’")
    .replace(/ΓÇÿ/g, "‘")
    .replace(/ΓÇ£/g, "“")
    .replace(/ΓÇ¥/g, "”")
    .replace(/ΓÇô/g, "–")
    .replace(/ΓÇö/g, "—")
    .replace(/ΓÇª/g, "…")
    .replace(/ΓÇó/g, "•")
    .replace(/├⌐/g, "é")
    .replace(/├¿/g, "è");
}

function stripTags(html) {
  return decodeEntities(
    String(html || "")
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " ")
  )
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeUrl(u) {
  let raw = decodeEntities(String(u || "").trim());
  raw = raw.replace(/%(?![0-9a-fA-F]{2})/g, "%25");
  return raw.replace(/[ \[\]{}|^`]/g, (c) => {
    if (c === " ") return "%20";
    if (c === "[") return "%5B";
    if (c === "]") return "%5D";
    if (c === "{") return "%7B";
    if (c === "}") return "%7D";
    if (c === "|") return "%7C";
    if (c === "^") return "%5E";
    if (c === "`") return "%60";
    return c;
  });
}

function resolveUrl(base, rel) {
  const s = String(rel || "").trim();
  if (/^https?:\/\//i.test(s)) return s;
  if (s.startsWith("//")) return "https:" + s;
  const m = String(base || "").match(/^(https?:\/\/[^\/]+)/i);
  const origin = m ? m[1] : "";
  if (s.startsWith("/")) return origin + s;
  return origin + "/" + s.replace(/^\.?\//, "");
}

function normTitle(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function pad2(n) {
  const s = String(n);
  return s.length < 2 ? "0" + s : s;
}

async function fetchText(url, opts) {
  opts = opts || {};
  const headers = {
    "User-Agent": UA,
    Accept: opts.accept || "text/html,application/xhtml+xml,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
  };
  if (opts.referer) headers.Referer = opts.referer;
  if (opts.headers) {
    const keys = Object.keys(opts.headers);
    for (let i = 0; i < keys.length; i++) headers[keys[i]] = opts.headers[keys[i]];
  }
  try {
    const r = await fetch(normalizeUrl(url), { headers: headers, redirect: "follow" });
    let text = "";
    try {
      text = await r.text();
    } catch (_) {
      text = "";
    }
    return { ok: !!r.ok, status: r.status || 0, url: r.url || url, text: text };
  } catch (_) {
    return { ok: false, status: 0, url: url, text: "" };
  }
}

/* --------------------------- quality & media utils -------------------------- */

function qualityInfo(text) {
  const t = String(text || "");
  let res = 0;
  let label = "";
  const m = t.match(/(2160p|4k|1080p|720p|480p|360p)/i);
  if (m) {
    const x = m[1].toLowerCase();
    if (x === "4k" || x === "2160p") {
      res = 2160;
      label = "2160p 4K";
    } else {
      res = parseInt(x, 10) || 0;
      label = x;
    }
  }
  const tags = [];
  if (/remux/i.test(t)) tags.push("REMUX");
  if (/web-?dl/i.test(t)) tags.push("WEB-DL");
  else if (/bluray|blu-ray/i.test(t)) tags.push("BluRay");
  else if (/hdtc|hdcam|camrip/i.test(t)) tags.push("HDTC");
  if (/hevc|h\.?265|x265/i.test(t)) tags.push("HEVC");
  else if (/h\.?264|x264/i.test(t)) tags.push("H264");
  if (/\bhdr10?\b/i.test(t)) tags.push("HDR");
  if (/\b(dv|dolby\s*vision)\b/i.test(t)) tags.push("DV");
  const sm = t.match(/(\d+(?:\.\d+)?\s*(?:gb|mb|tb))/i);
  return {
    res: res,
    label: label,
    tags: tags.slice(0, 5),
    size: sm ? sm[1].replace(/(\d)([a-zA-Z]{2})$/, "$1 $2").replace(/\s+/g, " ").toUpperCase() : "",
  };
}

function qualityRank(text) {
  return qualityInfo(text).res || 0;
}

function qualityDisplay(q) {
  const parts = [];
  if (q.label) parts.push(q.label);
  for (let i = 0; i < q.tags.length; i++) {
    if (q.tags[i] !== q.label && parts.indexOf(q.tags[i]) < 0) parts.push(q.tags[i]);
  }
  if (q.size) parts.push(q.size);
  return parts.join(" • ");
}

function rot13(s) {
  return String(s).replace(/[A-Za-z]/g, (c) => {
    const b = c <= "Z" ? 65 : 97;
    return String.fromCharCode(((c.charCodeAt(0) - b + 13) % 26) + b);
  });
}

/* --------------------------- HDHub4u HTML parsing --------------------------- */

function metaContent(html, key) {
  const esc = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re1 = new RegExp(
    '<meta[^>]+(?:property|name)=["\']' + esc + '["\'][^>]*content=["\']([^"\']*)["\']',
    "i"
  );
  const re2 = new RegExp(
    '<meta[^>]+content=["\']([^"\']*)["\'][^>]*(?:property|name)=["\']' + esc + '["\']',
    "i"
  );
  const m = html.match(re1) || html.match(re2);
  return m ? decodeEntities(m[1]) : "";
}

function parseHdCards(html) {
  const out = [];
  const parts = String(html || "").split(/<article\b/i).slice(1);
  for (let i = 0; i < parts.length; i++) {
    const chunk = parts[i].split(/<\/article>/i)[0];
    const hm = chunk.match(/<a\b[^>]*href=["']([^"']+)["']/i);
    if (!hm) continue;
    const href = decodeEntities(hm[1]);
    let isSeries = false;
    let slug = "";
    let m = href.match(/\/webseries\/([^\/?#"']+)/i);
    if (m) {
      isSeries = true;
      slug = m[1];
    } else {
      m = href.match(/\/movie\/([^\/?#"']+)/i);
      if (m) slug = m[1];
    }
    if (!slug) continue;
    const imgM = chunk.match(/<img[^>]+src=["']([^"']+)["']/i);
    const titleM = chunk.match(
      /class=["'][^"']*movie-title[^"']*["'][^>]*>([\s\S]*?)<\/div>/i
    );
    let year = "";
    const ym =
      chunk.match(/itemprop=["']dateCreated["'][^>]*content=["'](\d{4})/i) ||
      chunk.match(/itemprop=["']datePublished["'][^>]*>\s*(\d{4})\s*</i) ||
      chunk.match(/class=["'][^"']*release-year[^"']*["'][^>]*>\s*(\d{4})/i);
    if (ym) year = ym[1];
    const ratingM = chunk.match(/class=["'][^"']*rating-badge[^"']*["'][^>]*>([\s\S]*?)<\/span>/i);
    if (!year) {
      const ty = chunk.match(/\((19|20)\d{2}\)/);
      if (ty) year = ty[0].replace(/[()]/g, "");
    }
    let title = titleM ? stripTags(titleM[1]) : slug.replace(/-/g, " ");
    title = title.replace(/^Download\s+/i, "").trim();
    out.push({
      slug: slug,
      isSeries: isSeries,
      title: title,
      year: year,
      poster: imgM ? decodeEntities(imgM[1]) : "",
      rating: ratingM ? stripTags(ratingM[1]) : "",
    });
  }
  return out;
}

function cardToMeta(card, type) {
  const isSeries = type === "series" || type === "tv";
  return {
    id: "4khub:hdh:" + (isSeries ? "series" : "movie") + ":" + card.slug,
    type: isSeries ? "series" : "movie",
    name: card.title,
    poster: card.poster,
    posterShape: "poster",
    releaseInfo: card.year || "",
    description: "",
  };
}

function parseHdDetail(html, isSeries) {
  let name = "";
  let poster = "";
  let description = "";
  let year = "";
  let publishedYear = "";
  let genres = [];

  // JSON-LD Movie / TVSeries
  const re = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html))) {
    let j = null;
    try {
      j = JSON.parse(String(m[1] || "").trim());
    } catch (_) {
      j = null;
    }
    if (!j) continue;
    const items = [];
    if (Object.prototype.toString.call(j) === "[object Array]") {
      for (let i = 0; i < j.length; i++) items.push(j[i]);
    } else if (j["@graph"] && j["@graph"].length) {
      for (let i = 0; i < j["@graph"].length; i++) items.push(j["@graph"][i]);
    } else {
      items.push(j);
    }
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (!it) continue;
      const t = String(it["@type"] || "");
      const isMovieType = /^Movie$/i.test(t);
      const isTvType = /TVSeries|TVMiniSeries|TVShow/i.test(t);
      if (!isMovieType && !isTvType) continue;
      if (isSeries && !isTvType) continue;
      if (!isSeries && !isMovieType) continue;
      if (!name && it.name) name = stripTags(String(it.name));
      if (!poster && it.image) {
        const img = Object.prototype.toString.call(it.image) === "[object Array]"
          ? it.image[0]
          : it.image;
        if (typeof img === "string") poster = decodeEntities(img);
        else if (img && img.url) poster = decodeEntities(String(img.url));
      }
      if (!description && it.description) {
        description = fixMojibake(stripTags(String(it.description)));
      }
      if (!year && it.dateCreated) {
        const ym = String(it.dateCreated).match(/(?:19|20)\d{2}/);
        if (ym) year = ym[0];
      }
      if (!publishedYear && it.datePublished) {
        const ym = String(it.datePublished).match(/(?:19|20)\d{2}/);
        if (ym) publishedYear = ym[0];
      }
      if (genres.length === 0 && it.genre) {
        const raw = [];
        if (Object.prototype.toString.call(it.genre) === "[object Array]") {
          for (let k = 0; k < it.genre.length; k++) {
            const arr = String(it.genre[k] || "").split(",");
            for (let q = 0; q < arr.length; q++) raw.push(arr[q]);
          }
        } else {
          const arr = String(it.genre).split(",");
          for (let q = 0; q < arr.length; q++) raw.push(arr[q]);
        }
        for (let k = 0; k < raw.length; k++) {
          const g = fixMojibake(stripTags(raw[k]));
          if (!g) continue;
          if (/hubcloud|gdrive|gdflix|dual audio|multi-audio|multi audio|full hd|480p|720p|1080p|2160p|hindi|english|clean/i.test(g)) continue;
          if (genres.indexOf(g) < 0) genres.push(g);
        }
        genres = genres.slice(0, 5);
      }
    }
  }

  // Fallbacks: og:title / title / og:image / description
  const ogTitle = metaContent(html, "og:title");
  const titleTagM = html.match(/<title>([\s\S]*?)<\/title>/i);
  const titleTag = titleTagM ? stripTags(titleTagM[1]) : "";
  let titleSrc = ogTitle || titleTag;
  titleSrc = titleSrc.replace(/\s*\|\s*HDHub4u\s*$/i, "").replace(/^Download\s+/i, "").trim();
  if (!year) {
    const ym = titleSrc.match(/\((\d{4})\)/);
    if (ym) year = ym[1];
  }
  if (!year && publishedYear) year = publishedYear;
  if (!name) {
    name = titleSrc.replace(/\((\d{4})\)[\s\S]*$/, "").trim() || titleSrc;
  }
  if (!poster) poster = metaContent(html, "og:image");
  if (!description) {
    description = metaContent(html, "description") || metaContent(html, "og:description");
  }
  return {
    name: name,
    year: year,
    poster: poster,
    description: description,
    genres: genres,
  };
}

function parsePrepareHref(rawHref, rawLabel) {
  const href = decodeEntities(String(rawHref || ""));
  const q = href.indexOf("?");
  if (q < 0) return null;
  const query = href.slice(q + 1);
  const um = query.match(/(?:^|&)url=([^&]+)/i);
  if (!um) return null;
  let inner = um[1];
  for (let i = 0; i < 3; i++) {
    try {
      const d = decodeURIComponent(inner);
      if (d === inner) break;
      inner = d;
    } catch (_) {
      break;
    }
  }
  if (!/^https?:\/\//i.test(inner)) return null;
  const tm = query.match(/(?:^|&)title=([^&]+)/i);
  let title = "";
  if (tm) {
    try {
      title = decodeURIComponent(tm[1].replace(/\+/g, " "));
    } catch (_) {
      title = tm[1].replace(/\+/g, " ");
    }
  }
  return {
    prepare: resolveUrl(SITE, href),
    inner: decodeEntities(inner.trim()),
    title: fixMojibake(title),
    anchor: rawLabel ? fixMojibake(stripTags(rawLabel)) : "",
  };
}

function parseHdPrepares(html) {
  const out = [];
  const seen = {};
  const re = /<a\b[^>]*href=["']([^"']*\/download-prepare\?[^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(html))) {
    const p = parsePrepareHref(m[1], m[2]);
    if (!p) continue;
    if (seen[p.prepare]) continue;
    seen[p.prepare] = 1;
    out.push(p);
  }
  return out;
}

function parseHdEpisodeNumbers(title, badge, seasonIdx) {
  const t = String(title || "");
  if (/season\s*(zip|pack)|complete\s+season|season\s+\d+\s*(zip|pack)/i.test(t)) {
    return { season: 0, episode: 0, seasonPack: true };
  }
  let season = 0;
  let episode = 0;
  const seM = t.match(/S(\d{1,2})\s*[.\- ]?\s*E(\d{1,3})/i);
  if (seM) {
    season = parseInt(seM[1], 10) || 0;
    episode = parseInt(seM[2], 10) || 0;
  }
  if (!season) {
    const sM = t.match(/\bSeason\s*(\d{1,2})\b/i);
    if (sM) season = parseInt(sM[1], 10) || 0;
  }
  if (!episode) {
    const eM = t.match(/\bEpisode\s*(\d{1,3})\b/i) || t.match(/\bEp\s*(\d{1,3})\b/i);
    if (eM) episode = parseInt(eM[1], 10) || 0;
  }
  const bm = String(badge || "").match(/S(\d{1,2})\s*E(\d{1,3})/i);
  if (bm) {
    if (!season) season = parseInt(bm[1], 10) || 0;
    if (!episode) episode = parseInt(bm[2], 10) || 0;
  }
  if (!season && seasonIdx) season = parseInt(seasonIdx, 10) || 0;
  return { season: season, episode: episode, seasonPack: false };
}

function parseHdEpisodes(html) {
  const out = [];
  const parts = String(html || "").split(/class=["']episode-card["']/i).slice(1);
  for (let i = 0; i < parts.length; i++) {
    const chunk = parts[i].split(/class=["']episode-card["']/i)[0];
    const bm = chunk.match(/class=["'][^"']*episode-number-badge[^"']*["'][^>]*>([\s\S]*?)<\//i);
    const badge = bm ? stripTags(bm[1]) : "";
    const tm = chunk.match(/class=["'][^"']*episode-title[^"']*["'][^>]*>([\s\S]*?)<\/h4>/i);
    const title = tm ? stripTags(tm[1]) : "";
    const dim = chunk.match(/data-season-idx=["'](\d{1,2})["']/i);
    const nums = parseHdEpisodeNumbers(title, badge, dim ? dim[1] : "");
    if (nums.seasonPack) continue;
    const season = nums.season;
    const episode = nums.episode;
    if (!episode) continue;
    const pm = chunk.match(/href=["']([^"']*download-prepare[^"']*)["']/i);
    const prepare = pm ? parsePrepareHref(pm[1]) : null;
    if (!prepare) continue;
    out.push({
      season: season,
      episode: episode,
      title: title || "S" + pad2(season) + "E" + pad2(episode),
      prepare: prepare,
    });
  }
  return out;
}

/* ------------------------- direct link extraction ------------------------- */

function extractDirectLinks(html) {
  const seen = {};
  const out = [];
  const pxlM = html.match(/var\s+pxl\s*=\s*["']([^"']+)["']/i);
  const pxlOverride = pxlM ? decodeEntities(pxlM[1]) : "";
  const are = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = are.exec(html))) {
    let href = decodeEntities(m[1]);
    const label = stripTags(m[2]);
    if (!/^https?:\/\//i.test(href)) continue;
    if (/pixeldrain\./i.test(href) && pxlOverride) href = pxlOverride;
    let kind = "";
    let size = "";
    const sz = label.match(/(\d+(?:\.\d+)?\s*(?:GB|MB|TB))/i);
    if (sz) size = sz[1].replace(/(\d)([a-zA-Z]{2})$/, "$1 $2").replace(/\s+/g, " ").toUpperCase();
    if (/r2\.cloudflarestorage\.com/i.test(href)) kind = "r2";
    else if (/workers\.dev/i.test(href)) kind = "workers";
    else if (/cloudpaglu/i.test(href)) kind = "cloudpaglu";
    else if (/instadl/i.test(href)) kind = "instadl";
    else if (/pixeldrain\./i.test(href)) {
      const pm = href.match(/pixeldrain\.[a-z]+\/(?:u|api\/file)\/([A-Za-z0-9]+)/i);
      if (pm) {
        href = "https://pixeldrain.dev/api/file/" + pm[1];
        kind = "pixeldrain";
      }
    }
    if (!kind) continue;
    if (seen[href]) continue;
    seen[href] = 1;
    out.push({ href: href, label: label, kind: kind, size: size });
  }
  return out;
}

function candidatePriority(kind) {
  if (kind === "r2") return 1;
  if (kind === "pixeldrain") return 2;
  if (kind === "cloudpaglu") return 3;
  if (kind === "workers") return 4;
  if (kind === "instadl") return 5;
  return 9;
}

function orderDirects(list) {
  const arr = (list || []).slice();
  arr.sort((a, b) => candidatePriority(a.kind) - candidatePriority(b.kind));
  return arr;
}

function serverLabel(kind) {
  if (kind === "r2") return "HubCloud R2 CDN";
  if (kind === "workers") return "GDFlix / HubCloud Worker CDN";
  if (kind === "cloudpaglu") return "GDFlix Quick CDN";
  if (kind === "pixeldrain") return "HubCloud PixelDrain";
  if (kind === "instadl") return "GDFlix Cloud";
  return "CDN";
}

function titleOf(html) {
  const tm = String(html || "").match(/<title>([\s\S]*?)<\/title>/i);
  if (!tm) return "";
  return stripTags(tm[1])
    .replace(/^GDFlix\s*\|\s*/i, "")
    .replace(/^HubCloud\s*\|\s*/i, "")
    .trim();
}

async function probeDirect(url, kind) {
  const u = normalizeUrl(url);
  const k = String(kind || "").toLowerCase();
  const ctOk = (ct) =>
    /video\/(matroska|x-matroska|mp4|webm|quicktime|mp2t)|matroska|octet-stream/.test(ct);

  // Workers/GDFlix and PixelDrain support HEAD: fast liveness + quota check without
  // downloading a probe body. A quota-exceeded worker returns 403 even when a cached
  // small GET range may still answer 206.
  if (k === "workers" || k === "pixeldrain") {
    try {
      const h = await fetch(u, {
        method: "HEAD",
        headers: { "User-Agent": UA },
        redirect: "follow",
      });
      const hct = String(h.headers.get("content-type") || "").toLowerCase();
      if (h.ok && (h.status === 200 || h.status === 206) && ctOk(hct)) {
        return {
          url: url,
          finalUrl: h.url || url,
          status: h.status,
          kind: "mkv",
          ct: hct,
          range: String(h.headers.get("content-range") || ""),
          acao: String(h.headers.get("access-control-allow-origin") || ""),
        };
      }
      if (h.status && h.status !== 405 && h.status !== 501 && h.status !== 0) {
        return null;
      }
    } catch (_) {}
  }

  try {
    const useTail = k === "workers";
    const r = await fetch(u, {
      headers: {
        "User-Agent": UA,
        Range: useTail ? "bytes=1048576-1114111" : "bytes=0-65535",
      },
      redirect: "follow",
    });
    if (!r.ok || (r.status !== 200 && r.status !== 206)) return null;
    const buf = await r.arrayBuffer();
    const b = new Uint8Array(buf);
    const ct = String(r.headers.get("content-type") || "").toLowerCase();
    const range = String(r.headers.get("content-range") || "");
    if (useTail) {
      if (r.status !== 206 || b.length < 32768) return null;
      if (!ctOk(ct) && !(b.length >= 65536 && range)) return null;
      return {
        url: url,
        finalUrl: r.url || url,
        status: r.status,
        kind: "video",
        ct: ct,
        range: range,
        acao: String(r.headers.get("access-control-allow-origin") || ""),
      };
    }
    if (b.length < 12) return null;
    const m0 = b[0];
    const m1 = b[1];
    const m2 = b[2];
    const m3 = b[3];
    let videoKind = "";
    if (m0 === 0x1a && m1 === 0x45 && m2 === 0xdf && m3 === 0xa3) videoKind = "mkv";
    else if (m0 === 0x47 && b.length > 376 && b[188] === 0x47) videoKind = "ts";
    else if (
      b.length > 7 &&
      ((b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) ||
        (b[4] === 0x73 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) ||
        (b[4] === 0x6d && b[5] === 0x6f && b[6] === 0x6f && b[7] === 0x66))
    ) {
      videoKind = "mp4";
    } else if (/video\/(matroska|x-matroska|mp4|webm|quicktime)/.test(ct)) {
      videoKind = "video";
    } else {
      return null;
    }
    return {
      url: url,
      finalUrl: r.url || url,
      status: r.status,
      kind: videoKind,
      ct: ct,
      range: range,
      acao: String(r.headers.get("access-control-allow-origin") || ""),
    };
  } catch (_) {
    return null;
  }
}

/* --------------------------- chain resolvers --------------------------- */

function decodeGreenmotorsPayload(b64) {
  const step1 = atob(String(b64 || "").replace(/\s+/g, ""));
  const step2 = atob(step1);
  const step3 = rot13(step2);
  const json = JSON.parse(atob(step3));
  return atob(json.o);
}

async function resolveHubUrl(hcUrl) {
  const hc = await fetchText(hcUrl, { referer: SITE + "/" });
  if (!hc.ok || !hc.text) return { direct: [], dest: hcUrl };
  const fileTitle = titleOf(hc.text);
  const dm =
    hc.text.match(/<a[^>]*id=["']download["'][^>]*href=["']([^"']+)["']/i) ||
    hc.text.match(/<a[^>]*href=["']([^"']+)["'][^>]*id=["']download["']/i);
  if (!dm) return { direct: [], dest: hcUrl, fileTitle: fileTitle };
  const gxUrl = decodeEntities(dm[1]);
  const gx = await fetchText(gxUrl, { referer: hcUrl });
  return {
    dest: hcUrl,
    fileTitle: fileTitle,
    direct: extractDirectLinks(gx.text || ""),
    gxStatus: gx.status,
  };
}

async function resolveGdChain(innerUrl, referer) {
  const fd = await fetchText(innerUrl, { referer: referer || SITE + "/" });
  if (!fd.ok || !fd.text) return { direct: [], fdUrl: fd.url };
  const fileTitle = titleOf(fd.text);
  let size = "";
  const sm = stripTags(fd.text).match(/Size\s*:\s*([\d.]+\s*(?:GB|MB|TB))/i);
  if (sm) size = sm[1].replace(/(\d)([a-zA-Z]{2})$/, "$1 $2").toUpperCase();
  const cm =
    fd.text.match(/href=["']([^"']*\/cloud\/[^"']+)["']/i) ||
    fd.text.match(/href=["']([^"']*\/cflare\/[^"']+)["']/i);
  if (!cm) return { direct: [], fileTitle: fileTitle, size: size, fdUrl: fd.url };
  const cloudUrl = resolveUrl(fd.url || innerUrl, decodeEntities(cm[1]));
  const cl = await fetchText(cloudUrl, { referer: fd.url || innerUrl });
  const cTitle = titleOf(cl.text);
  return {
    direct: extractDirectLinks(cl.text || ""),
    fileTitle: cTitle || fileTitle,
    size: size,
    fdUrl: fd.url,
    cloudUrl: cloudUrl,
    cloudStatus: cl.status,
  };
}

/* --------------------------- TMDB / IMDb resolution --------------------------- */

async function tmdbGet(path, env) {
  const keys = [];
  if (env && env.tmdbPrimaryKey) keys.push(env.tmdbPrimaryKey);
  if (env && env.tmdbFallbackKey && env.tmdbFallbackKey !== keys[0]) {
    keys.push(env.tmdbFallbackKey);
  }
  const bases = [TMDB_BASE, TMDB_BASE_FALLBACK];
  for (let i = 0; i < keys.length; i++) {
    for (let b = 0; b < bases.length; b++) {
      const url =
        bases[b] +
        path +
        (path.indexOf("?") >= 0 ? "&" : "?") +
        "api_key=" +
        encodeURIComponent(keys[i]);
      try {
        const r = await fetchText(url, { accept: "application/json" });
        if (r.ok && r.text) {
          try {
            const j = JSON.parse(r.text);
            if (j) return j;
          } catch (_) {}
        }
      } catch (_) {}
    }
  }
  return null;
}

async function resolveExternalId(isSeries, id, env) {
  const parts = String(id || "").split(":");
  const prefix = (parts[0] || "").toLowerCase();
  const titles = [];
  let year = "";
  let season = 1;
  let episode = 1;

  if (prefix === "tmdb") {
    const tmdbId = parseInt(parts[1] || "", 10);
    if (isSeries) {
      season = parseInt(parts[2] || "1", 10) || 1;
      episode = parseInt(parts[3] || "1", 10) || 1;
    }
    if (tmdbId) {
      const j = await tmdbGet((isSeries ? "/tv/" : "/movie/") + tmdbId, env);
      if (j) {
        const a = isSeries ? j.name || j.original_name : j.title || j.original_title;
        const b = isSeries ? j.original_name : j.original_title;
        if (a) titles.push(a);
        if (b && titles.indexOf(b) < 0) titles.push(b);
        year = String(j.release_date || j.first_air_date || "").slice(0, 4);
      }
    }
  } else if (prefix === "imdb" || /^tt\d+$/i.test(prefix)) {
    const imdbId = prefix === "imdb" ? parts[1] || "" : parts[0];
    if (isSeries) {
      if (prefix === "imdb") {
        season = parseInt(parts[2] || "1", 10) || 1;
        episode = parseInt(parts[3] || "1", 10) || 1;
      } else {
        season = parseInt(parts[1] || "1", 10) || 1;
        episode = parseInt(parts[2] || "1", 10) || 1;
      }
    }
    if (imdbId) {
      const found = await tmdbGet(
        "/find/" + encodeURIComponent(imdbId) + "?external_source=imdb_id",
        env
      );
      if (found) {
        const arr = isSeries ? found.tv_results : found.movie_results;
        if (arr && arr.length) {
          const it = arr[0];
          const a = isSeries ? it.name || it.original_name : it.title || it.original_title;
          const b = isSeries ? it.original_name : it.original_title;
          if (a) titles.push(a);
          if (b && titles.indexOf(b) < 0) titles.push(b);
          year = String(it.first_air_date || it.release_date || "").slice(0, 4);
        }
      }
      if (titles.length === 0) {
        const cm = await fetchText(
          "https://v3-cinemeta.strem.io/meta/" +
            (isSeries ? "series" : "movie") +
            "/" +
            imdbId +
            ".json",
          { accept: "application/json" }
        );
        if (cm.ok && cm.text) {
          try {
            const m = JSON.parse(cm.text).meta || {};
            if (m.name) titles.push(m.name);
            year = String(m.releaseInfo || m.year || "").slice(0, 4);
          } catch (_) {}
        }
      }
    }
  }
  return { titles: titles, year: year, season: season, episode: episode };
}

async function searchCardForTarget(titleList, year, isSeries, season) {
  let cards = [];
  for (let qi = 0; qi < titleList.length; qi++) {
    const q = titleList[qi];
    if (!q) continue;
    const r = await fetchText(SITE + "/search?q=" + encodeURIComponent(q), {
      referer: SITE + "/",
    });
    if (!r.ok || !r.text) continue;
    cards = parseHdCards(r.text).filter((c) => (isSeries ? c.isSeries : !c.isSeries));
    if (cards.length > 0) break;
  }
  if (cards.length === 0) return null;
  let best = null;
  let bestScore = -1;
  for (let i = 0; i < cards.length; i++) {
    const c = cards[i];
    const cn = normTitle(c.title);
    let score = 0;
    for (let ti = 0; ti < titleList.length; ti++) {
      const nt = normTitle(titleList[ti]);
      if (!nt) continue;
      let s = 0;
      if (cn === nt) s = 100;
      else if (cn.indexOf(nt) >= 0 || nt.indexOf(cn) >= 0) s = 60;
      else {
        const a = nt.split(" ");
        const b = cn.split(" ");
        let hits = 0;
        let total = 0;
        for (let k = 0; k < a.length; k++) {
          if (a[k].length > 2) {
            total++;
            if (b.indexOf(a[k]) >= 0) hits++;
          }
        }
        s = total > 0 ? Math.round((40 * hits) / total) : 0;
      }
      if (s > score) score = s;
    }
    if (year && c.year && String(c.year) === String(year)) score += 30;
    if (isSeries) {
      const sm = c.title.match(/season\s*(\d{1,2})/i);
      if (sm) {
        const cs = parseInt(sm[1], 10);
        if (cs === season) score += 35;
        else score -= 45;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }
  if (!best || bestScore < 30) return null;
  return best;
}

/* --------------------------------- handlers --------------------------------- */

async function handleCatalog({ type, extra, env }) {
  try {
    const isSeries = type === "series" || type === "tv";
    const search = String((extra && extra.search) || "").trim();
    const skip = Math.max(0, parseInt((extra && extra.skip) || "0", 10) || 0);
    let res;
    if (search) {
      res = await fetchText(SITE + "/search?q=" + encodeURIComponent(search), {
        referer: SITE + "/",
      });
    } else {
      const page = Math.floor(skip / PAGE_SIZE) + 1;
      const url =
        page <= 1
          ? SITE + "/"
          : SITE +
            "/?page=" +
            page +
            "&genre=&sort=latest&type=" +
            (isSeries ? "series" : "all");
      res = await fetchText(url, { referer: SITE + "/" });
    }
    if (!res.ok || !res.text) return { metas: [] };
    const cards = parseHdCards(res.text).filter((c) =>
      isSeries ? c.isSeries : !c.isSeries
    );
    const offset = search ? 0 : skip % PAGE_SIZE;
    return {
      metas: cards.slice(offset, offset + PAGE_SIZE).map((c) => cardToMeta(c, type)),
    };
  } catch (_) {
    return { metas: [] };
  }
}

async function handleMeta({ type, id, env }) {
  try {
    const isSeries = type === "series" || type === "tv";
    const stremioType = isSeries ? "series" : "movie";
    const parts = String(id || "").split(":");
    let slug = "";
    if (parts[1] === "movie" || parts[1] === "series") {
      slug = String(parts[2] || "").trim();
    } else {
      slug = String(parts[1] || parts[0] || "").trim();
    }
    if (!slug) return { meta: null };
    const pageUrl = SITE + "/" + (isSeries ? "webseries" : "movie") + "/" + slug;
    const r = await fetchText(pageUrl, { referer: SITE + "/" });
    if (!r.ok || !r.text) return { meta: null };
    const head = parseHdDetail(r.text, isSeries);
    const meta = {
      id: "4khub:hdh:" + (isSeries ? "series" : "movie") + ":" + slug,
      type: stremioType,
      name: head.name,
      poster: head.poster,
      background: head.poster,
      description: head.description,
      releaseInfo: head.year || "",
      genres: head.genres || [],
    };
    if (isSeries) {
      const eps = parseHdEpisodes(r.text);
      const seen = {};
      const videos = [];
      for (let i = 0; i < eps.length; i++) {
        const e = eps[i];
        if (!e.season || !e.episode) continue;
        const key = e.season + ":" + e.episode;
        if (seen[key]) continue;
        seen[key] = 1;
        videos.push({
          id: "4khub:hdh:series:" + slug + ":" + e.season + ":" + e.episode,
          title: "S" + pad2(e.season) + "E" + pad2(e.episode),
          season: e.season,
          episode: e.episode,
          overview: "",
        });
      }
      // fallback: links without .episode-card wrapper
      if (videos.length === 0) {
        const preps = parseHdPrepares(r.text);
        for (let i = 0; i < preps.length; i++) {
          const p = preps[i];
          const sm = p.title.match(/Season\s*(\d{1,2})\D+Episode\s*(\d{1,3})/i);
          if (!sm) continue;
          const s = parseInt(sm[1], 10) || 0;
          const ep = parseInt(sm[2], 10) || 0;
          if (!s || !ep) continue;
          const key = s + ":" + ep;
          if (seen[key]) continue;
          seen[key] = 1;
          videos.push({
            id: "4khub:hdh:series:" + slug + ":" + s + ":" + ep,
            title: "S" + pad2(s) + "E" + pad2(ep),
            season: s,
            episode: ep,
            overview: "",
          });
        }
      }
      videos.sort((a, b) => a.season - b.season || a.episode - b.episode);
      meta.videos = videos;
    }
    return { meta: meta };
  } catch (_) {
    return { meta: null };
  }
}

async function handleStream({ type, id, env, deadlineAt }) {
  try {
    const startedAt = Date.now();
    const isSeries = type === "series" || type === "tv";
    const rawParts = String(id || "").split(":");
    const prefix = (rawParts[0] || "").toLowerCase();
    let slug = "";
    let season = 1;
    let episode = 1;
    let titleList = [];
    let year = "";

    if (prefix === "hdhub4u") {
      if (rawParts[1] === "movie" || rawParts[1] === "series") {
        slug = String(rawParts[2] || "").trim();
        if (isSeries) {
          season = parseInt(rawParts[3] || "1", 10) || 1;
          episode = parseInt(rawParts[4] || "1", 10) || 1;
        }
      } else {
        slug = String(rawParts[1] || "").trim();
        if (isSeries) {
          season = parseInt(rawParts[2] || "1", 10) || 1;
          episode = parseInt(rawParts[3] || "1", 10) || 1;
        }
      }
    } else {
      const ext = await resolveExternalId(isSeries, id, env);
      titleList = ext.titles || [];
      year = ext.year || "";
      season = ext.season || 1;
      episode = ext.episode || 1;
      if (titleList.length === 0) return { streams: [] };
      const card = await searchCardForTarget(titleList, year, isSeries, season);
      if (!card) return { streams: [] };
      slug = card.slug;
    }
    if (!slug) return { streams: [] };

    const pageUrl = SITE + "/" + (isSeries ? "webseries" : "movie") + "/" + slug;
    const det = await fetchText(pageUrl, { referer: SITE + "/" });
    if (!det.ok || !det.text) return { streams: [] };
    const head = parseHdDetail(det.text, isSeries);

    // Collect only 4K/1080p sources. Movie prepare titles repeat every quality from the
    // page heading, so the real quality comes from the anchor label ("4K", "1080p"...)
    // plus the file name returned by the chain. Series cards get season/episode from the
    // title (the site badge is off by one when a Season Zip card is present).
    const sources = [];
    const seenInner = {};
    if (isSeries) {
      const eps = parseHdEpisodes(det.text);
      for (let i = 0; i < eps.length; i++) {
        const e = eps[i];
        if (e.season !== season || e.episode !== episode) continue;
        const qInfo = qualityInfo(e.title + " " + (e.prepare && e.prepare.anchor ? e.prepare.anchor : ""));
        // Unknown quality is common on series cards (e.g. "Season 5 Episode 1");
        // resolve the chain and read the real resolution from the file title.
        if (qInfo.res && qInfo.res !== 2160 && qInfo.res !== 1080) continue;
        if (seenInner[e.prepare.inner]) continue;
        seenInner[e.prepare.inner] = 1;
        sources.push({
          prepare: e.prepare,
          titleText: e.title + " " + e.prepare.title,
          qualityText: e.title + " " + (e.prepare.anchor || ""),
          resHint: qInfo.res,
          sizeHint: qInfo.size || "",
        });
      }
      if (sources.length === 0) {
        const preps = parseHdPrepares(det.text);
        for (let i = 0; i < preps.length; i++) {
          const p = preps[i];
          const nums = parseHdEpisodeNumbers(p.title, "", "");
          if (nums.season !== season || nums.episode !== episode) continue;
          const qInfo = qualityInfo(p.title + " " + (p.anchor || ""));
          if (qInfo.res && qInfo.res !== 2160 && qInfo.res !== 1080) continue;
          if (seenInner[p.inner]) continue;
          seenInner[p.inner] = 1;
          sources.push({
            prepare: p,
            titleText: p.title,
            qualityText: p.title + " " + (p.anchor || ""),
            resHint: qInfo.res,
            sizeHint: qInfo.size || "",
          });
        }
      }
    } else {
      const preps = parseHdPrepares(det.text);
      for (let i = 0; i < preps.length; i++) {
        const p = preps[i];
        if (seenInner[p.inner]) continue;
        const aq = qualityInfo(p.anchor || "");
        if (aq.res && aq.res !== 2160 && aq.res !== 1080) continue;
        seenInner[p.inner] = 1;
        sources.push({
          prepare: p,
          titleText: p.title,
          qualityText: p.anchor || p.title,
          resHint: aq.res || 0,
          sizeHint: aq.size || "",
        });
      }
    }
    if (sources.length === 0) return { streams: [] };
    sources.sort((a, b) => (b.resHint || 0) - (a.resHint || 0));

    const streams = [];
    const seenUrl = {};
    const epTag = isSeries ? " • S" + pad2(season) + "E" + pad2(episode) : "";
    const deadline = deadlineAt || startedAt + 19000;
    const maxSources = Math.min(sources.length, 4);
    const h1M = det.text.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
    const h1Text = h1M ? stripTags(h1M[1]) : "";

    for (let si = 0; si < sources.length && si < maxSources; si++) {
      if (Date.now() > deadline) break;
      if (streams.length >= 6) break;
      const src = sources[si];
      const p = src.prepare;
      let chain = null;
      try {
        if (/hubcloud\./i.test(p.inner)) {
          chain = await resolveHubUrl(p.inner);
        } else {
          chain = await resolveGdChain(p.inner, p.prepare);
        }
      } catch (_) {
        chain = null;
      }
      if (!chain) continue;
      const ordered = orderDirects(chain.direct || []);
      if (ordered.length === 0) continue;

      const fileQ = qualityInfo(chain.fileTitle || "");
      const res = fileQ.res || src.resHint || 0;
      if (res !== 2160 && res !== 1080) continue;
      const q = qualityInfo(
        String(res) +
          "p " +
          (chain.fileTitle || "") +
          " " +
          (src.qualityText || "") +
          " " +
          (src.titleText || "") +
          " " +
          (p.anchor || "")
      );
      q.res = res;
      q.label = res === 2160 ? "2160p 4K" : "1080p";
      if (chain.size) {
        q.size = chain.size;
      } else if (!q.size && src.sizeHint) {
        q.size = src.sizeHint;
      }

      const audioInfo = extractAudioInfo(
        h1Text +
          " " +
          metaContent(det.text, "description") +
          " " +
          (p.title || "") +
          " " +
          (p.anchor || "") +
          " " +
          (src.titleText || "") +
          " " +
          (chain.fileTitle || "")
      );

      // Emit the first alive mirror for this variant (R2 needs no probe); keep going
      // through other sources so both 4K and 1080p variants are returned.
      for (let j = 0; j < ordered.length && j < 2; j++) {
        if (Date.now() > deadline) break;
        const d = ordered[j];
        if (seenUrl[d.href]) continue;
        if (d.size && !q.size) q.size = d.size;
        let media = null;
        if (d.kind === "r2") {
          media = {
            url: normalizeUrl(d.href),
            finalUrl: normalizeUrl(d.href),
            status: 206,
            kind: "mkv",
          };
        } else {
          try {
            media = await probeDirect(d.href, d.kind);
          } catch (_) {
            media = null;
          }
        }
        if (!media) continue;
        seenUrl[d.href] = 1;
        const qLabel = qualityDisplay(q) || "HD";
        const titleLines = [
          head.name + (head.year ? " (" + head.year + ")" : "") + epTag,
          "HDHub4u • " + serverLabel(d.kind) + " • " + qLabel,
        ];
        streams.push({
          name:
            "Nothing-P • HDHub4u\n" +
            (q.label || "HD") +
            (d.kind === "r2" ? " ⚡" : ""),
          title: titleLines.join("\n"),
          url: normalizeUrl(d.href),
          audio: audioInfo,
          behaviorHints: {
            notWebReady: true,
            bingeGroup:
              "hdh-" +
              slug +
              "-" +
              (q.label || "hd") +
              (isSeries ? "-s" + pad2(season) : ""),
          },
        });
        break;
      }
    }
    return { streams: streams.slice(0, 10) };
  } catch (_) {
    return { streams: [] };
  }
}
  return {
    manifest,
    handleCatalog,
    handleMeta,
    handleStream,
    resolveExternalId,
    searchCardForTarget,
  };
})();

/* ============================ merged addon (4KHub) ============================ */

const manifest = {
  id: "community.4khub.local",
  version: "1.0.6",
  name: "Nothing-P • 4KHub",
  description:
    "Phim 4K/1080p gộp 4KHDHub + HDHub4u: chỉ trả chất lượng 2160p/1080p, hiển thị nhãn + dòng kiểu Fiml4K kèm dòng âm thanh (AC3/EAC3/DTS/TrueHD/Atmos...), không có catalog (chỉ meta + stream), chuẩn hoá URL + probe HEAD/nhỏ để loại mirror chết, ưu tiên 1080p/PixelDrain/R2 và giới hạn thời gian để luôn trả luồng trong timeout, CDN trực tiếp R2/Worker/CloudPaglu/PixelDrain, chạy trên máy qua Local JS",
  idPrefixes: ["4khub", "tmdb", "imdb", "tt"],
  resources: [
    { name: "meta", types: ["movie", "series"], idPrefixes: ["4khub"] },
    {
      name: "stream",
      types: ["movie", "series"],
      idPrefixes: ["4khub", "tmdb", "imdb", "tt"],
    },
  ],
  types: ["movie", "series"],
};

function pad2Top(n) {
  const s = String(n);
  return s.length < 2 ? "0" + s : s;
}

function parseResFromText(text) {
  const t = String(text || "");
  if (/\b(2160p|4k)\b/i.test(t)) return 2160;
  if (/\b1080p\b/i.test(t)) return 1080;
  if (/\b720p\b/i.test(t)) return 720;
  if (/\b480p\b/i.test(t)) return 480;
  if (/\b360p\b/i.test(t)) return 360;
  return 0;
}

function streamRank(st) {
  const t = String((st && st.title) || "");
  if (/\b2160p\b|4K UHD/i.test(t)) return 2160;
  if (/\b1080p\b|1080p Full HD/i.test(t)) return 1080;
  if (/\b720p\b/i.test(t)) return 720;
  if (/\b480p\b/i.test(t)) return 480;
  return 0;
}

/* Fiml4K-style stream card:
 * name  = "Nothing-P • 4KHub\n[4K UHD • DV • HDR]"
 * title = "🎬 <Tên> • <Năm>" / "🎬 <Tên> • Mùa N - Tập M (SxxExx) • <Năm>"
 *         "📺 4K UHD (2160p) • DV • HDR • REMUX • BluRay • HEVC" / "📺 1080p Full HD"
 *         "🔊 Hindi: Dolby Digital Plus (EAC3) 5.1 • English: Dolby TrueHD Atmos 7.1"
 *         "💾 64.89 GB • ⚡ <Server> (CDN trực tiếp)"
 */
function formatFimlStyleStream(st) {
  if (!st || !st.url) return null;
  const rawTitle = String(st.title || "");
  const lines = rawTitle.split("\n");
  const line0 = (lines[0] || "").trim();
  const line1 = (lines[1] || "").trim();
  const parts = line1.split(" • ").map((x) => x.trim()).filter(Boolean);
  if (parts.length === 0) return null;

  let res = 0;
  for (let i = 0; i < parts.length; i++) {
    const r = parseResFromText(parts[i]);
    if (r === 2160 || r === 1080) {
      res = r;
      break;
    }
  }
  if (!res) res = parseResFromText(rawTitle);
  if (res !== 2160 && res !== 1080) return null;

  const sourceName = parts[0] || "4KHub";
  const server = parts.length > 1 ? parts[1] : sourceName;
  const qParts = parts.slice(2);
  let size = "";
  const fmtTags = [];
  let hasDV = false;
  let hasHDR = false;
  for (let i = 0; i < qParts.length; i++) {
    const p = qParts[i];
    if (/^\d+(?:[.,]\d+)?\s*(?:GB|MB|TB)$/i.test(p)) {
      size = p.toUpperCase().replace(/\s+/g, " ");
      continue;
    }
    if (/^(\d{3,4}p|4k)$/i.test(p)) continue;
    if (/^(dv|dovi|dolby\s*vision)$/i.test(p)) {
      hasDV = true;
      continue;
    }
    if (/^(hdr|hdr10|hdr10\+)$/i.test(p)) {
      hasHDR = true;
      continue;
    }
    if (
      fmtTags.indexOf(p) < 0 &&
      /^(REMUX|WEB-?DL|BluRay|Blu-Ray|HDTC|HDCAM|CAMRip|HEVC|H\.?265|x265|H264|H\.?264|x264)$/i.test(p)
    ) {
      fmtTags.push(p);
    }
  }
  if (/\b(dv|dovi|dolby\s*vision)\b/i.test(rawTitle)) hasDV = true;
  if (/\b(hdr|hdr10|hdr10\+)\b/i.test(rawTitle)) hasHDR = true;

  let hdrBadge = "";
  if (hasDV && hasHDR) hdrBadge = "DV • HDR";
  else if (hasDV) hdrBadge = "Dolby Vision";
  else if (hasHDR) hdrBadge = "HDR";

  let titleName = line0;
  let year = "";
  let seasonN = null;
  let episodeN = null;
  const epM = titleName.match(/•\s*S(\d{1,2})E(\d{1,3})\s*$/);
  if (epM) {
    seasonN = parseInt(epM[1], 10) || 0;
    episodeN = parseInt(epM[2], 10) || 0;
    titleName = titleName.slice(0, titleName.length - epM[0].length).trim();
  }
  const ym = titleName.match(/\s*\((\d{4})\)\s*$/);
  if (ym) {
    year = ym[1];
    titleName = titleName.slice(0, titleName.length - ym[0].length).trim();
  }
  if (!titleName) titleName = "Phim";

  let lineTitle;
  if (seasonN != null && episodeN != null) {
    lineTitle =
      "🎬 " +
      titleName +
      " • Mùa " +
      seasonN +
      " - Tập " +
      episodeN +
      " (S" +
      pad2Top(seasonN) +
      "E" +
      pad2Top(episodeN) +
      ")" +
      (year ? " • " + year : "");
  } else {
    lineTitle = "🎬 " + titleName + (year ? " • " + year : "");
  }

  const resBadge = res === 2160 ? "4K UHD" : "1080p FHD";
  const resText = res === 2160 ? "4K UHD (2160p)" : "1080p Full HD";
  const name =
    "Nothing-P • 4KHub\n[" +
    resBadge +
    (hdrBadge ? " • " + hdrBadge : "") +
    "]";
  const videoBits = [resText, hdrBadge];
  for (let i = 0; i < fmtTags.length; i++) videoBits.push(fmtTags[i]);
  const videoLine = "📺 " + videoBits.filter(Boolean).join(" • ");
  const audioLine =
    st.audio && String(st.audio).trim()
      ? "🔊 " + String(st.audio).trim()
      : "🌐 Âm thanh gốc";
  const extra = [];
  if (size) extra.push("💾 " + size);
  extra.push("⚡ " + (server || sourceName) + " (CDN trực tiếp)");

  return {
    name: name,
    title: [lineTitle, videoLine, audioLine, extra.join(" • ")].join("\n"),
    url: st.url,
    behaviorHints: st.behaviorHints,
  };
}

function streamServerTier(st) {
  const t = String((st && st.title) || "");
  if (/R2 CDN/i.test(t)) return 1;
  if (/PixelDrain/i.test(t)) return 2;
  if (/CloudPaglu|Quick CDN/i.test(t)) return 3;
  if (/GDFlix/i.test(t)) return 4;
  if (/Worker/i.test(t)) return 5;
  return 6;
}

function streamSizeMb(st) {
  const m = String((st && st.title) || "").match(/(\d+(?:[.,]\d+)?)\s*(TB|GB|MB)/i);
  if (!m) return 1e12;
  const v = parseFloat(m[1].replace(",", "."));
  const u = m[2].toUpperCase();
  return u === "TB" ? v * 1048576 : u === "GB" ? v * 1024 : v;
}

function finalizeStreams(list) {
  const out = [];
  const seen = {};
  const ordered = [];
  for (let i = 0; i < (list || []).length; i++) {
    const st = list[i];
    if (!st || !st.url || seen[st.url]) continue;
    seen[st.url] = 1;
    ordered.push(st);
  }
  // Highest resolution first; within the same resolution prefer the fastest CDN
  // (R2 > PixelDrain > CloudPaglu > GDFlix > Worker) and the smaller file so the
  // player starts sooner.
  ordered.sort((a, b) => {
    const rr = streamRank(b) - streamRank(a);
    if (rr !== 0) return rr;
    const st = streamServerTier(a) - streamServerTier(b);
    if (st !== 0) return st;
    return streamSizeMb(a) - streamSizeMb(b);
  });
  for (let i = 0; i < ordered.length; i++) {
    const fmt = formatFimlStyleStream(ordered[i]);
    if (!fmt) continue;
    out.push(fmt);
  }
  return out;
}

async function handleMeta(req) {
  try {
    req = req || {};
    const s = String(req.id || "");
    if (s.indexOf("4khub:4kh:") === 0) {
      return await K4.handleMeta({
        type: req.type,
        id: "4khdhub:" + s.slice(10),
        env: req.env || {},
      });
    }
    if (s.indexOf("4khub:hdh:") === 0) {
      return await H4.handleMeta({
        type: req.type,
        id: "hdhub4u:" + s.slice(10),
        env: req.env || {},
      });
    }
    return { meta: null };
  } catch (_) {
    return { meta: null };
  }
}

async function handleStream(req) {
  try {
    req = req || {};
    const startedAt = Date.now();
    const type = req.type;
    const id = String(req.id || "");
    const env = req.env || {};
    const isSeries = type === "series" || type === "tv";
    const overallDeadline = startedAt + 21500;

    // Internal ids: 4khub:4kh:<slug>[:s:e]  |  4khub:hdh:movie|series:<slug>[:s:e]
    if (id.indexOf("4khub:4kh:") === 0) {
      const kRes = await K4.handleStream({
        type: type,
        id: "4khdhub:" + id.slice(10),
        env: env,
        deadlineAt: overallDeadline,
      });
      return { streams: finalizeStreams((kRes && kRes.streams) || []) };
    }
    if (id.indexOf("4khub:hdh:") === 0) {
      const hRes = await H4.handleStream({
        type: type,
        id: "hdhub4u:" + id.slice(10),
        env: env,
        deadlineAt: overallDeadline,
      });
      return { streams: finalizeStreams((hRes && hRes.streams) || []) };
    }
    // Legacy ids from the two pre-merge addons
    if (id.indexOf("4khdhub:") === 0) {
      const lkRes = await K4.handleStream({
        type: type,
        id: id,
        env: env,
        deadlineAt: overallDeadline,
      });
      return { streams: finalizeStreams((lkRes && lkRes.streams) || []) };
    }
    if (id.indexOf("hdhub4u:") === 0) {
      const lhRes = await H4.handleStream({
        type: type,
        id: id,
        env: env,
        deadlineAt: overallDeadline,
      });
      return { streams: finalizeStreams((lhRes && lhRes.streams) || []) };
    }

    // External id (tmdb:/imdb:/tt...) -> resolve once, query both providers.
    const ext = await K4.resolveExternalId(isSeries, id, env);
    const titles = ext.titles || [];
    if (titles.length === 0) return { streams: [] };
    const season = ext.season || 1;
    const episode = ext.episode || 1;
    const year = ext.year || "";
    const collected = [];
    const seen = {};

    // 4KHDHub first: its chains resolve to R2/PixelDrain (fastest to start) and
    // usually cover both 4K and 1080p in one pass. Hard-cap it so the total stays
    // well under the host timeout.
    let got2160 = false;
    let got1080 = false;
    const kDeadline = Math.min(overallDeadline - 2000, startedAt + 12500);
    if (Date.now() < kDeadline) {
      try {
        const kCard = await K4.searchCardForTarget(titles, year, isSeries);
        if (kCard) {
          const kId =
            "4khdhub:" +
            kCard.slug +
            (isSeries ? ":" + season + ":" + episode : "");
          const kRes = await K4.handleStream({
            type: type,
            id: kId,
            env: env,
            deadlineAt: kDeadline,
          });
          const ks = (kRes && kRes.streams) || [];
          for (let i = 0; i < ks.length; i++) {
            if (!ks[i] || !ks[i].url || seen[ks[i].url]) continue;
            seen[ks[i].url] = 1;
            collected.push(ks[i]);
            const rk = streamRank(ks[i]);
            if (rk === 2160) got2160 = true;
            if (rk === 1080) got1080 = true;
          }
        }
      } catch (_) {}
    }

    // HDHub4u is only a fallback/top-up: skip it when 4KHDHub already returned both
    // qualities (saves 2-4s of worker probes).
    const needH4 =
      collected.length === 0 || !got2160 || !got1080 || collected.length < 2;
    if (needH4 && Date.now() < overallDeadline - 2500) {
      try {
        const hCard = await H4.searchCardForTarget(titles, year, isSeries, season);
        if (hCard) {
          const hId =
            "hdhub4u:" +
            (isSeries ? "series" : "movie") +
            ":" +
            hCard.slug +
            (isSeries ? ":" + season + ":" + episode : "");
          const hRes = await H4.handleStream({
            type: type,
            id: hId,
            env: env,
            deadlineAt: Math.min(Date.now() + 3200, overallDeadline - 1200),
          });
          const hs = (hRes && hRes.streams) || [];
          for (let i = 0; i < hs.length; i++) {
            if (!hs[i] || !hs[i].url || seen[hs[i].url]) continue;
            seen[hs[i].url] = 1;
            collected.push(hs[i]);
          }
        }
      } catch (_) {}
    }

    return { streams: finalizeStreams(collected) };
  } catch (_) {
    return { streams: [] };
  }
}

module.exports = {
  manifest,
  handleMeta,
  handleStream,
};
