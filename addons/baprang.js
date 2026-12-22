/**
 * Nothing-P • Baprang — Online Local Stremio Addon for Aio-Stream
 *
 * Runs directly on the user's device inside QuickJS + OkHttp + LocalProxyHttpServer:
 *  - Dynamic base domain resolved from the official link hub https://www.phimlongtieng.app/
 *    (reads WEB_URL / WEB_DOMAIN; falls back to https://www.baprang2.com)
 *  - Catalog / search from the live base domain (phim lẻ, phim bộ, thể loại)
 *  - Detail page metadata from JSON-LD + HTML (episodes, status, audio label)
 *  - Watch page payload decrypted with pure-JS PBKDF2-HMAC-SHA512 + AES-256-CBC
 *    (CryptoJSAesDecrypt, zero external deps, QuickJS ES2020 compliant)
 *  - vpm.php exposes multiple backend sources: Motchill HLS, Rophim HLS,
 *    AbyssCDN MP4 (AES-256-CTR + MD5 /sora/ path), LoadVid HLS (POST resolve-token)
 *  - Emits one stream card per resolved source; HLS via localProxy hls-rewrite +
 *    autoUnwrapTs (ad-only placeholder playlists are filtered out), Abyss MP4 via
 *    native localProxy abyss-cdn chunk mode (direct Edge-CDN chunks + fristDatas
 *    head), LoadVid via data:application/vnd.apple.mpegurl manifest
 *  - Supports native baprang:<slug> IDs and cross-addon tmdb: / imdb: / tt IDs
 */

const DEFAULT_BASE_URL = "https://www.baprang2.com";
const LINK_HUB_URL = "https://www.phimlongtieng.app/";
let BASE_URL = DEFAULT_BASE_URL;
const DEFAULT_TMDB_BASE = "https://api.themoviedb.org/3";
const CINEMETA_BASE = "https://v3-cinemeta.strem.io";
const MOBILE_USER_AGENT =
  "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";

const PAGE_SIZE_MAIN = 28;
const PAGE_SIZE_GENRE = 40;
const SEARCH_PAGE1_SIZE = 24;
const SEARCH_NEXT_SIZE = 40;

const GENRE_CATALOGS = [
  { slug: "hanh-dong", name: "Hành Động" },
  { slug: "hoat-hinh", name: "Hoạt Hình" },
  { slug: "kinh-di", name: "Kinh Dị" },
  { slug: "hai-huoc", name: "Hài Hước" },
  { slug: "tinh-cam", name: "Tình Cảm" },
  { slug: "tam-ly", name: "Tâm Lý" },
  { slug: "hinh-su", name: "Hình Sự" },
  { slug: "co-trang", name: "Cổ Trang" },
];

const CATALOG_CONFIG = {
  baprang_movies: {
    kind: "list",
    path: "/phim-le/",
    pageSize: PAGE_SIZE_MAIN,
    defaultType: "movie",
  },
  baprang_series: {
    kind: "list",
    path: "/phim-bo/",
    pageSize: PAGE_SIZE_MAIN,
    defaultType: "series",
  },
};
for (let gi = 0; gi < GENRE_CATALOGS.length; gi++) {
  CATALOG_CONFIG["baprang_" + GENRE_CATALOGS[gi].slug] = {
    kind: "genre",
    slug: GENRE_CATALOGS[gi].slug,
    pageSize: PAGE_SIZE_GENRE,
    defaultType: "movie",
  };
}

const manifestCatalogs = [
  {
    type: "movie",
    id: "baprang_movies",
    name: "Baprang • Phim Lẻ Mới",
    pageSize: PAGE_SIZE_MAIN,
    extra: [
      { name: "search", isRequired: false },
      { name: "skip", isRequired: false },
    ],
  },
  {
    type: "series",
    id: "baprang_series",
    name: "Baprang • Phim Bộ Mới",
    pageSize: PAGE_SIZE_MAIN,
    extra: [{ name: "skip", isRequired: false }],
  },
];
for (let gj = 0; gj < GENRE_CATALOGS.length; gj++) {
  manifestCatalogs.push({
    type: "movie",
    id: "baprang_" + GENRE_CATALOGS[gj].slug,
    name: "Baprang • " + GENRE_CATALOGS[gj].name,
    pageSize: PAGE_SIZE_GENRE,
    extra: [{ name: "skip", isRequired: false }],
  });
}

const manifest = {
  id: "community.baprang.local",
  version: "1.2.3",
  name: "Nothing-P • Baprang",
  description:
    "Phim Vietsub, Lồng Tiếng, Thuyết Minh từ Baprang (tự lấy domain động từ phimlongtieng.app; nhiều nguồn: Motchill HLS, Rophim HLS, Abyss MP4, LoadVid HLS; giải mã CryptoJS PBKDF2-SHA512 + AES-256-CBC, Abyss AES-256-CTR + MD5; Abyss phát trực tiếp qua localProxy abyss-cdn; HLS gửi Referer/Origin theo đúng trang player nguồn và tự lọc playlist HLS quảng cáo)",
  idPrefixes: ["baprang", "tmdb", "imdb", "tt"],
  resources: [
    "catalog",
    { name: "meta", types: ["movie", "series"], idPrefixes: ["baprang"] },
    {
      name: "stream",
      types: ["movie", "series"],
      idPrefixes: ["baprang", "tmdb", "imdb", "tt"],
    },
  ],
  types: ["movie", "series"],
  catalogs: manifestCatalogs,
};

// ============================================================
// Pure-JS Text / HTML Utilities (ES2020 / QuickJS)
// ============================================================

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
    .replace(/\b(htv3|tvh|ace|media|iqiyi|netflix|fpt|play|tvb|sao|vtv|remux|ban quyen|vietdub|long tieng|thuyet minh|vietsub|phu de|voice-over|dubbing|full|hd|fhd|1080p|720p|4k)\b/gi, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function slugifyQuery(str) {
  return foldVietnamese(str)
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

const HTML_ENTITY_MAP = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
  ndash: "–", mdash: "—", hellip: "…", laquo: "«", raquo: "»",
  ldquo: "“", rdquo: "”", lsquo: "‘", rsquo: "’", bull: "•", middot: "·",
  copy: "©", reg: "®", trade: "™", deg: "°", times: "×", divide: "÷",
  Agrave: "À", Aacute: "Á", Acirc: "Â", Atilde: "Ã", Abreve: "Ă",
  Egrave: "È", Eacute: "É", Ecirc: "Ê", Igrave: "Ì", Iacute: "Í",
  Ograve: "Ò", Oacute: "Ó", Ocirc: "Ô", Otilde: "Õ",
  Ugrave: "Ù", Uacute: "Ú", Ucirc: "Û", Yacute: "Ý", Dstrok: "Đ",
  agrave: "à", aacute: "á", acirc: "â", atilde: "ã", abreve: "ă",
  egrave: "è", eacute: "é", ecirc: "ê", igrave: "ì", iacute: "í",
  ograve: "ò", oacute: "ó", ocirc: "ô", otilde: "õ",
  ugrave: "ù", uacute: "ú", ucirc: "û", yacute: "ý", dstrok: "đ",
  Oslash: "Ø", oslash: "ø", AElig: "Æ", aelig: "æ", szlig: "ß",
  Ccedil: "Ç", ccedil: "ç", yuml: "ÿ", Yuml: "Ÿ",
};

function decodeHtml(str) {
  return String(str || "")
    .replace(/&#x([0-9a-fA-F]+);/g, function (_, h) {
      try {
        return String.fromCodePoint(parseInt(h, 16));
      } catch (_) {
        return "";
      }
    })
    .replace(/&#(\d+);/g, function (_, n) {
      try {
        return String.fromCodePoint(parseInt(n, 10));
      } catch (_) {
        return "";
      }
    })
    .replace(/&([a-zA-Z][a-zA-Z0-9]+);/g, function (m, name) {
      return Object.prototype.hasOwnProperty.call(HTML_ENTITY_MAP, name)
        ? HTML_ENTITY_MAP[name]
        : m;
    })
    .replace(/\u00a0/g, " ")
    .trim();
}

function stripTags(html) {
  return decodeHtml(
    String(html || "")
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
  );
}

function stripComments(html) {
  return String(html || "").replace(/<!--[\s\S]*?-->/g, "");
}

function safeDecode(str) {
  try {
    return decodeURIComponent(String(str || ""));
  } catch (_) {
    return String(str || "");
  }
}

function attrOf(tag, name) {
  const m = String(tag || "").match(
    new RegExp("(?:^|\\s)" + name + '="([^"]*)"', "i")
  );
  return m ? decodeHtml(m[1]) : "";
}

// ============================================================
// Pure-JS SHA-512 / HMAC-SHA512 / PBKDF2-SHA512 / AES-256-CBC
// ============================================================

const SHA512_K_HEX = (
  "428a2f98d728ae22 7137449123ef65cd b5c0fbcfec4d3b2f e9b5dba58189dbbc " +
  "3956c25bf348b538 59f111f1b605d019 923f82a4af194f9b ab1c5ed5da6d8118 " +
  "d807aa98a3030242 12835b0145706fbe 243185be4ee4b28c 550c7dc3d5ffb4e2 " +
  "72be5d74f27b896f 80deb1fe3b1696b1 9bdc06a725c71235 c19bf174cf692694 " +
  "e49b69c19ef14ad2 efbe4786384f25e3 0fc19dc68b8cd5b5 240ca1cc77ac9c65 " +
  "2de92c6f592b0275 4a7484aa6ea6e483 5cb0a9dcbd41fbd4 76f988da831153b5 " +
  "983e5152ee66dfab a831c66d2db43210 b00327c898fb213f bf597fc7beef0ee4 " +
  "c6e00bf33da88fc2 d5a79147930aa725 06ca6351e003826f 142929670a0e6e70 " +
  "27b70a8546d22ffc 2e1b21385c26c926 4d2c6dfc5ac42aed 53380d139d95b3df " +
  "650a73548baf63de 766a0abb3c77b2a8 81c2c92e47edaee6 92722c851482353b " +
  "a2bfe8a14cf10364 a81a664bbc423001 c24b8b70d0f89791 c76c51a30654be30 " +
  "d192e819d6ef5218 d69906245565a910 f40e35855771202a 106aa07032bbd1b8 " +
  "19a4c116b8d2d0c8 1e376c085141ab53 2748774cdf8eeb99 34b0bcb5e19b48a8 " +
  "391c0cb3c5c95a63 4ed8aa4ae3418acb 5b9cca4f7763e373 682e6ff3d6b2b8a3 " +
  "748f82ee5defb2fc 78a5636f43172f60 84c87814a1f0ab72 8cc702081a6439ec " +
  "90befffa23631e28 a4506cebde82bde9 bef9a3f7b2c67915 c67178f2e372532b " +
  "ca273eceea26619c d186b8c721c0c207 eada7dd6cde0eb1e f57d4f7fee6ed178 " +
  "06f067aa72176fba 0a637dc5a2c898a6 113f9804bef90dae 1b710b35131c471b " +
  "28db77f523047d84 32caab7b40c72493 3c9ebe0a15c9bebc 431d67c49c100d4c " +
  "4cc5d4becb3e42b6 597f299cfc657e2a 5fcb6fab3ad6faec 6c44198c4a475817"
).split(" ");
const SHA512_KH = new Uint32Array(80);
const SHA512_KL = new Uint32Array(80);
for (let i = 0; i < 80; i++) {
  SHA512_KH[i] = parseInt(SHA512_K_HEX[i].slice(0, 8), 16);
  SHA512_KL[i] = parseInt(SHA512_K_HEX[i].slice(8), 16);
}
const SHA512_IV_HEX = (
  "6a09e667f3bcc908 bb67ae8584caa73b 3c6ef372fe94f82b a54ff53a5f1d36f1 " +
  "510e527fade682d1 9b05688c2b3e6c1f 1f83d9abfb41bd6b 5be0cd19137e2179"
).split(" ");
const SHA512_IVH = new Uint32Array(8);
const SHA512_IVL = new Uint32Array(8);
for (let i = 0; i < 8; i++) {
  SHA512_IVH[i] = parseInt(SHA512_IV_HEX[i].slice(0, 8), 16);
  SHA512_IVL[i] = parseInt(SHA512_IV_HEX[i].slice(8), 16);
}

function sha512Compress(sh, sl, Wh, Wl) {
  for (let t = 16; t < 80; t++) {
    const xh = Wh[t - 15], xl = Wl[t - 15];
    const r1h = ((xh >>> 1) | (xl << 31)) >>> 0, r1l = ((xl >>> 1) | (xh << 31)) >>> 0;
    const r8h = ((xh >>> 8) | (xl << 24)) >>> 0, r8l = ((xl >>> 8) | (xh << 24)) >>> 0;
    const sh7h = (xh >>> 7) >>> 0, sh7l = ((xl >>> 7) | (xh << 25)) >>> 0;
    const s0h = (r1h ^ r8h ^ sh7h) >>> 0, s0l = (r1l ^ r8l ^ sh7l) >>> 0;
    const yh = Wh[t - 2], yl = Wl[t - 2];
    const r19h = ((yh >>> 19) | (yl << 13)) >>> 0, r19l = ((yl >>> 19) | (yh << 13)) >>> 0;
    const r61h = ((yl >>> 29) | (yh << 3)) >>> 0, r61l = ((yh >>> 29) | (yl << 3)) >>> 0;
    const sh6h = (yh >>> 6) >>> 0, sh6l = ((yl >>> 6) | (yh << 26)) >>> 0;
    const s1h = (r19h ^ r61h ^ sh6h) >>> 0, s1l = (r19l ^ r61l ^ sh6l) >>> 0;
    let lo = (Wl[t - 16] + s0l) >>> 0;
    let c = lo < Wl[t - 16] ? 1 : 0;
    let s = (lo + Wl[t - 7]) >>> 0;
    c += s < lo ? 1 : 0;
    lo = s;
    s = (lo + s1l) >>> 0;
    c += s < lo ? 1 : 0;
    lo = s;
    Wl[t] = lo;
    Wh[t] = (Wh[t - 16] + s0h + Wh[t - 7] + s1h + c) >>> 0;
  }

  let ah = sh[0], al = sl[0], bh = sh[1], bl = sl[1], ch = sh[2], cl = sl[2], dh = sh[3], dl = sl[3];
  let eh = sh[4], el = sl[4], fh = sh[5], fl = sl[5], gh = sh[6], gl = sl[6], hh = sh[7], hl = sl[7];

  for (let i = 0; i < 80; i++) {
    const e14h = ((eh >>> 14) | (el << 18)) >>> 0, e14l = ((el >>> 14) | (eh << 18)) >>> 0;
    const e18h = ((eh >>> 18) | (el << 14)) >>> 0, e18l = ((el >>> 18) | (eh << 14)) >>> 0;
    const e41h = ((el >>> 9) | (eh << 23)) >>> 0, e41l = ((eh >>> 9) | (el << 23)) >>> 0;
    const S1h = (e14h ^ e18h ^ e41h) >>> 0, S1l = (e14l ^ e18l ^ e41l) >>> 0;
    const chh = ((eh & fh) ^ (~eh & gh)) >>> 0, chl = ((el & fl) ^ (~el & gl)) >>> 0;
    const kh = SHA512_KH[i], kl = SHA512_KL[i], wh = Wh[i], wl = Wl[i];

    let lo = (hl + S1l) >>> 0;
    let c = lo < hl ? 1 : 0;
    let s = (lo + chl) >>> 0;
    c += s < lo ? 1 : 0;
    lo = s;
    s = (lo + kl) >>> 0;
    c += s < lo ? 1 : 0;
    lo = s;
    s = (lo + wl) >>> 0;
    c += s < lo ? 1 : 0;
    const t1l = s;
    const t1h = (hh + S1h + chh + kh + wh + c) >>> 0;

    const a28h = ((ah >>> 28) | (al << 4)) >>> 0, a28l = ((al >>> 28) | (ah << 4)) >>> 0;
    const a34h = ((al >>> 2) | (ah << 30)) >>> 0, a34l = ((ah >>> 2) | (al << 30)) >>> 0;
    const a39h = ((al >>> 7) | (ah << 25)) >>> 0, a39l = ((ah >>> 7) | (al << 25)) >>> 0;
    const S0h = (a28h ^ a34h ^ a39h) >>> 0, S0l = (a28l ^ a34l ^ a39l) >>> 0;
    const majh = ((ah & bh) ^ (ah & ch) ^ (bh & ch)) >>> 0;
    const majl = ((al & bl) ^ (al & cl) ^ (bl & cl)) >>> 0;
    const t2l = (S0l + majl) >>> 0;
    const c2 = t2l < S0l ? 1 : 0;
    const t2h = (S0h + majh + c2) >>> 0;

    hh = gh; hl = gl;
    gh = fh; gl = fl;
    fh = eh; fl = el;
    let nl = (dl + t1l) >>> 0;
    const ce = nl < dl ? 1 : 0;
    eh = (dh + t1h + ce) >>> 0; el = nl;
    dh = ch; dl = cl;
    ch = bh; cl = bl;
    bh = ah; bl = al;
    nl = (t1l + t2l) >>> 0;
    const ca = nl < t1l ? 1 : 0;
    ah = (t1h + t2h + ca) >>> 0; al = nl;
  }

  let lo, c;
  lo = (sl[0] + al) >>> 0; c = lo < sl[0] ? 1 : 0; sh[0] = (sh[0] + ah + c) >>> 0; sl[0] = lo;
  lo = (sl[1] + bl) >>> 0; c = lo < sl[1] ? 1 : 0; sh[1] = (sh[1] + bh + c) >>> 0; sl[1] = lo;
  lo = (sl[2] + cl) >>> 0; c = lo < sl[2] ? 1 : 0; sh[2] = (sh[2] + ch + c) >>> 0; sl[2] = lo;
  lo = (sl[3] + dl) >>> 0; c = lo < sl[3] ? 1 : 0; sh[3] = (sh[3] + dh + c) >>> 0; sl[3] = lo;
  lo = (sl[4] + el) >>> 0; c = lo < sl[4] ? 1 : 0; sh[4] = (sh[4] + eh + c) >>> 0; sl[4] = lo;
  lo = (sl[5] + fl) >>> 0; c = lo < sl[5] ? 1 : 0; sh[5] = (sh[5] + fh + c) >>> 0; sl[5] = lo;
  lo = (sl[6] + gl) >>> 0; c = lo < sl[6] ? 1 : 0; sh[6] = (sh[6] + gh + c) >>> 0; sl[6] = lo;
  lo = (sl[7] + hl) >>> 0; c = lo < sl[7] ? 1 : 0; sh[7] = (sh[7] + hh + c) >>> 0; sl[7] = lo;
}

function concatBytes(a, b) {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

function utf8ToBytes(str) {
  const s = String(str || "");
  const out = [];
  for (let i = 0; i < s.length; i++) {
    let code = s.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < s.length) {
      const next = s.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = ((code - 0xd800) << 10) + (next - 0xdc00) + 0x10000;
        i++;
      }
    }
    if (code < 0x80) out.push(code);
    else if (code < 0x800) out.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    else if (code < 0x10000) out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    else out.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 0x3f), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
  }
  return new Uint8Array(out);
}

function bytesToUtf8(bytes) {
  let out = "";
  let i = 0;
  const len = bytes.length;
  while (i < len) {
    const b0 = bytes[i++];
    if (b0 < 0x80) out += String.fromCharCode(b0);
    else if ((b0 & 0xe0) === 0xc0 && i < len) {
      out += String.fromCharCode(((b0 & 0x1f) << 6) | (bytes[i++] & 0x3f));
    } else if ((b0 & 0xf0) === 0xe0 && i + 1 < len) {
      const b1 = bytes[i++], b2 = bytes[i++];
      out += String.fromCharCode(((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f));
    } else if ((b0 & 0xf8) === 0xf0 && i + 2 < len) {
      const b1 = bytes[i++], b2 = bytes[i++], b3 = bytes[i++];
      let cp = ((b0 & 7) << 18) | ((b1 & 63) << 12) | ((b2 & 63) << 6) | (b3 & 63);
      cp -= 0x10000;
      out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
    } else out += "\ufffd";
  }
  return out;
}

function sha512Bytes(bytes) {
  const len = bytes.length;
  const bitHi = Math.floor(len / 0x20000000) >>> 0;
  const bitLo = (len << 3) >>> 0;
  const paddedLen = ((len + 17 + 127) >> 7) << 7;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[len] = 0x80;
  padded[paddedLen - 8] = (bitHi >>> 24) & 0xff;
  padded[paddedLen - 7] = (bitHi >>> 16) & 0xff;
  padded[paddedLen - 6] = (bitHi >>> 8) & 0xff;
  padded[paddedLen - 5] = bitHi & 0xff;
  padded[paddedLen - 4] = (bitLo >>> 24) & 0xff;
  padded[paddedLen - 3] = (bitLo >>> 16) & 0xff;
  padded[paddedLen - 2] = (bitLo >>> 8) & 0xff;
  padded[paddedLen - 1] = bitLo & 0xff;

  const sh = new Uint32Array(SHA512_IVH);
  const sl = new Uint32Array(SHA512_IVL);
  const Wh = new Uint32Array(80);
  const Wl = new Uint32Array(80);

  for (let off = 0; off < paddedLen; off += 128) {
    for (let i = 0; i < 16; i++) {
      const p = off + i * 8;
      Wh[i] = ((padded[p] << 24) | (padded[p + 1] << 16) | (padded[p + 2] << 8) | padded[p + 3]) >>> 0;
      Wl[i] = ((padded[p + 4] << 24) | (padded[p + 5] << 16) | (padded[p + 6] << 8) | padded[p + 7]) >>> 0;
    }
    sha512Compress(sh, sl, Wh, Wl);
  }

  const out = new Uint8Array(64);
  for (let i = 0; i < 8; i++) {
    out[i * 8] = (sh[i] >>> 24) & 0xff;
    out[i * 8 + 1] = (sh[i] >>> 16) & 0xff;
    out[i * 8 + 2] = (sh[i] >>> 8) & 0xff;
    out[i * 8 + 3] = sh[i] & 0xff;
    out[i * 8 + 4] = (sl[i] >>> 24) & 0xff;
    out[i * 8 + 5] = (sl[i] >>> 16) & 0xff;
    out[i * 8 + 6] = (sl[i] >>> 8) & 0xff;
    out[i * 8 + 7] = sl[i] & 0xff;
  }
  return out;
}

function hmacSha512(keyBytes, msgBytes) {
  let key = keyBytes;
  if (key.length > 128) key = sha512Bytes(key);
  const ipad = new Uint8Array(128);
  const opad = new Uint8Array(128);
  for (let i = 0; i < 128; i++) {
    const kb = i < key.length ? key[i] : 0;
    ipad[i] = kb ^ 0x36;
    opad[i] = kb ^ 0x5c;
  }
  const inner = sha512Bytes(concatBytes(ipad, msgBytes));
  return sha512Bytes(concatBytes(opad, inner));
}

function pbkdf2Sha512(passwordStr, saltBytes, iterations, dkLen) {
  const passBytes = utf8ToBytes(passwordStr);
  const blocks = Math.ceil(dkLen / 64);
  const out = new Uint8Array(blocks * 64);
  for (let b = 1; b <= blocks; b++) {
    const idx = new Uint8Array([(b >>> 24) & 0xff, (b >>> 16) & 0xff, (b >>> 8) & 0xff, b & 0xff]);
    let u = hmacSha512(passBytes, concatBytes(saltBytes, idx));
    const t = new Uint8Array(u);
    for (let i = 2; i <= iterations; i++) {
      u = hmacSha512(passBytes, u);
      for (let j = 0; j < 64; j++) t[j] ^= u[j];
    }
    out.set(t, (b - 1) * 64);
  }
  return out.subarray(0, dkLen);
}

const AES_SBOX = new Uint8Array([
  0x63,0x7c,0x77,0x7b,0xf2,0x6b,0x6f,0xc5,0x30,0x01,0x67,0x2b,0xfe,0xd7,0xab,0x76,
  0xca,0x82,0xc9,0x7d,0xfa,0x59,0x47,0xf0,0xad,0xd4,0xa2,0xaf,0x9c,0xa4,0x72,0xc0,
  0xb7,0xfd,0x93,0x26,0x36,0x3f,0xf7,0xcc,0x34,0xa5,0xe5,0xf1,0x71,0xd8,0x31,0x15,
  0x04,0xc7,0x23,0xc3,0x18,0x96,0x05,0x9a,0x07,0x12,0x80,0xe2,0xeb,0x27,0xb2,0x75,
  0x09,0x83,0x2c,0x1a,0x1b,0x6e,0x5a,0xa0,0x52,0x3b,0xd6,0xb3,0x29,0xe3,0x2f,0x84,
  0x53,0xd1,0x00,0xed,0x20,0xfc,0xb1,0x5b,0x6a,0xcb,0xbe,0x39,0x4a,0x4c,0x58,0xcf,
  0xd0,0xef,0xaa,0xfb,0x43,0x4d,0x33,0x85,0x45,0xf9,0x02,0x7f,0x50,0x3c,0x9f,0xa8,
  0x51,0xa3,0x40,0x8f,0x92,0x9d,0x38,0xf5,0xbc,0xb6,0xda,0x21,0x10,0xff,0xf3,0xd2,
  0xcd,0x0c,0x13,0xec,0x5f,0x97,0x44,0x17,0xc4,0xa7,0x7e,0x3d,0x64,0x5d,0x19,0x73,
  0x60,0x81,0x4f,0xdc,0x22,0x2a,0x90,0x88,0x46,0xee,0xb8,0x14,0xde,0x5e,0x0b,0xdb,
  0xe0,0x32,0x3a,0x0a,0x49,0x06,0x24,0x5c,0xc2,0xd3,0xac,0x62,0x91,0x95,0xe4,0x79,
  0xe7,0xc8,0x37,0x6d,0x8d,0xd5,0x4e,0xa9,0x6c,0x56,0xf4,0xea,0x65,0x7a,0xae,0x08,
  0xba,0x78,0x25,0x2e,0x1c,0xa6,0xb4,0xc6,0xe8,0xdd,0x74,0x1f,0x4b,0xbd,0x8b,0x8a,
  0x70,0x3e,0xb5,0x66,0x48,0x03,0xf6,0x0e,0x61,0x35,0x57,0xb9,0x86,0xc1,0x1d,0x9e,
  0xe1,0xf8,0x98,0x11,0x69,0xd9,0x8e,0x94,0x9b,0x1e,0x87,0xe9,0xce,0x55,0x28,0xdf,
  0x8c,0xa1,0x89,0x0d,0xbf,0xe6,0x42,0x68,0x41,0x99,0x2d,0x0f,0xb0,0x54,0xbb,0x16,
]);
const AES_RCON = [0x00, 0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80, 0x1b, 0x36];
const AES_INV_SBOX = new Uint8Array(256);
for (let i = 0; i < 256; i++) AES_INV_SBOX[AES_SBOX[i]] = i;

function aes256ExpandKey(keyBytes) {
  const rk = new Uint8Array(240);
  rk.set(keyBytes.subarray(0, 32));
  let gen = 32;
  let rcon = 1;
  const t = new Uint8Array(4);
  while (gen < 240) {
    for (let i = 0; i < 4; i++) t[i] = rk[gen - 4 + i];
    if (gen % 32 === 0) {
      const x = t[0];
      t[0] = AES_SBOX[t[1]] ^ AES_RCON[rcon++];
      t[1] = AES_SBOX[t[2]];
      t[2] = AES_SBOX[t[3]];
      t[3] = AES_SBOX[x];
    } else if (gen % 32 === 16) {
      for (let i = 0; i < 4; i++) t[i] = AES_SBOX[t[i]];
    }
    for (let i = 0; i < 4; i++) {
      rk[gen] = rk[gen - 32] ^ t[i];
      gen++;
    }
  }
  return rk;
}

function gfMul(a, b) {
  let p = 0;
  for (let i = 0; i < 8; i++) {
    if (b & 1) p ^= a;
    const hi = a & 0x80;
    a = (a << 1) & 0xff;
    if (hi) a ^= 0x1b;
    b >>= 1;
  }
  return p;
}

function aesInvShiftSub(s) {
  let t = s[13]; s[13] = s[9]; s[9] = s[5]; s[5] = s[1]; s[1] = t;
  t = s[2]; s[2] = s[10]; s[10] = t;
  t = s[6]; s[6] = s[14]; s[14] = t;
  t = s[3]; s[3] = s[7]; s[7] = s[11]; s[11] = s[15]; s[15] = t;
  for (let i = 0; i < 16; i++) s[i] = AES_INV_SBOX[s[i]];
}

function aes256DecryptBlock(input16, rk) {
  const s = new Uint8Array(16);
  for (let i = 0; i < 16; i++) s[i] = input16[i] ^ rk[224 + i];
  for (let round = 13; round >= 1; round--) {
    aesInvShiftSub(s);
    const off = round * 16;
    for (let i = 0; i < 16; i++) s[i] ^= rk[off + i];
    for (let c = 0; c < 4; c++) {
      const i = c * 4;
      const a0 = s[i], a1 = s[i + 1], a2 = s[i + 2], a3 = s[i + 3];
      s[i] = gfMul(a0, 14) ^ gfMul(a1, 11) ^ gfMul(a2, 13) ^ gfMul(a3, 9);
      s[i + 1] = gfMul(a0, 9) ^ gfMul(a1, 14) ^ gfMul(a2, 11) ^ gfMul(a3, 13);
      s[i + 2] = gfMul(a0, 13) ^ gfMul(a1, 9) ^ gfMul(a2, 14) ^ gfMul(a3, 11);
      s[i + 3] = gfMul(a0, 11) ^ gfMul(a1, 13) ^ gfMul(a2, 9) ^ gfMul(a3, 14);
    }
  }
  aesInvShiftSub(s);
  for (let i = 0; i < 16; i++) s[i] ^= rk[i];
  return s;
}

function hexToBytes(hex) {
  const h = String(hex || "").replace(/[^0-9a-fA-F]/g, "");
  const out = new Uint8Array(h.length >> 1);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.substr(i * 2, 2), 16);
  return out;
}

function base64ToBytes(b64) {
  let clean = String(b64 || "").replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/");
  while (clean.length % 4 !== 0) clean += "=";
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i) & 0xff;
  return out;
}

// CryptoJS-compatible AES-256-CBC decrypt for JSON {ciphertext, iv, salt}
function cryptoJsAesDecrypt(passphrase, encryptedJsonString) {
  const o = JSON.parse(encryptedJsonString);
  const key = pbkdf2Sha512(passphrase, hexToBytes(o.salt), 999, 32);
  const iv = hexToBytes(o.iv);
  const ct = base64ToBytes(o.ciphertext);
  const rk = aes256ExpandKey(key);
  const nBlocks = Math.floor(ct.length / 16);
  const pt = new Uint8Array(nBlocks * 16);
  let prev = iv;
  for (let b = 0; b < nBlocks; b++) {
    const block = ct.subarray(b * 16, b * 16 + 16);
    const dec = aes256DecryptBlock(block, rk);
    for (let i = 0; i < 16; i++) pt[b * 16 + i] = dec[i] ^ prev[i];
    prev = block;
  }
  let pad = pt.length ? pt[pt.length - 1] : 0;
  const total = pad >= 1 && pad <= 16 ? pt.length - pad : pt.length;
  return bytesToUtf8(pt.subarray(0, total));
}

// ============================================================
// Pure-JS MD5 / AES-256-CTR / Latin-1 (AbyssCDN + LoadVid)
// ============================================================

function md5BytesHex(bytes) {
  const len = bytes.length;
  const words = [];
  for (let i = 0; i < len; i++) {
    words[i >> 2] = (words[i >> 2] || 0) | ((bytes[i] & 0xff) << ((i % 4) * 8));
  }
  const bitLen = len * 8;
  words[bitLen >> 5] = (words[bitLen >> 5] || 0) | (0x80 << (bitLen % 32));
  const totalWords = (((len + 8) >> 6) + 1) * 16;
  while (words.length < totalWords) words.push(0);
  words[totalWords - 2] = bitLen >>> 0;
  words[totalWords - 1] = Math.floor(bitLen / 0x100000000);

  let a0 = 0x67452301 | 0;
  let b0 = 0xefcdab89 | 0;
  let c0 = 0x98badcfe | 0;
  let d0 = 0x10325476 | 0;

  const S = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
  ];
  const K = [
    0xd76aa478, 0xe8c7b756, 0x242070db, 0xc1bdceee, 0xf57c0faf, 0x4787c62a, 0xa8304613, 0xfd469501,
    0x698098d8, 0x8b44f7af, 0xffff5bb1, 0x895cd7be, 0x6b901122, 0xfd987193, 0xa679438e, 0x49b40821,
    0xf61e2562, 0xc040b340, 0x265e5a51, 0xe9b6c7aa, 0xd62f105d, 0x02441453, 0xd8a1e681, 0xe7d3fbc8,
    0x21e1cde6, 0xc33707d6, 0xf4d50d87, 0x455a14ed, 0xa9e3e905, 0xfcefa3f8, 0x676f02d9, 0x8d2a4c8a,
    0xfffa3942, 0x8771f681, 0x6d9d6122, 0xfde5380c, 0xa4beea44, 0x4bdecfa9, 0xf6bb4b60, 0xbebfbc70,
    0x289b7ec6, 0xeaa127fa, 0xd4ef3085, 0x04881d05, 0xd9d4d039, 0xe6db99e5, 0x1fa27cf8, 0xc4ac5665,
    0xf4292244, 0x432aff97, 0xab9423a7, 0xfc93a039, 0x655b59c3, 0x8f0ccc92, 0xffeff47d, 0x85845dd1,
    0x6fa87e4f, 0xfe2ce6e0, 0xa3014314, 0x4e0811a1, 0xf7537e82, 0xbd3af235, 0x2ad7d2bb, 0xeb86d391,
  ];

  for (let off = 0; off < totalWords; off += 16) {
    let a = a0, b = b0, c = c0, d = d0;
    for (let i = 0; i < 64; i++) {
      let f, g;
      if (i < 16) {
        f = (b & c) | (~b & d);
        g = i;
      } else if (i < 32) {
        f = (d & b) | (~d & c);
        g = (5 * i + 1) & 15;
      } else if (i < 48) {
        f = b ^ c ^ d;
        g = (3 * i + 5) & 15;
      } else {
        f = c ^ (b | ~d);
        g = (7 * i) & 15;
      }
      const temp = d;
      d = c;
      c = b;
      const sum = (a + f + K[i] + (words[off + g] | 0)) | 0;
      const rot = (sum << S[i]) | (sum >>> (32 - S[i]));
      b = (b + rot) | 0;
      a = temp;
    }
    a0 = (a0 + a) | 0;
    b0 = (b0 + b) | 0;
    c0 = (c0 + c) | 0;
    d0 = (d0 + d) | 0;
  }

  function toLeHex(v) {
    let h = "";
    for (let i = 0; i < 4; i++) {
      h += ((v >>> (i * 8)) & 0xff).toString(16).padStart(2, "0");
    }
    return h;
  }
  return toLeHex(a0) + toLeHex(b0) + toLeHex(c0) + toLeHex(d0);
}

function md5Utf8Hex(str) {
  return md5BytesHex(utf8ToBytes(String(str || "")));
}

// Replicates npm `md5` Number quirk: digits become bytes 0..9, not ASCII 48..57
function md5AbyssNumberHex(sizeNum) {
  const s = String(sizeNum);
  const bytes = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) {
    bytes[i] = Number(s.charAt(i)) & 0xff;
  }
  return md5BytesHex(bytes);
}

function bytesToLatin1(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += String.fromCharCode(bytes[i] & 0xff);
  }
  return out;
}

function latin1ToBytes(str) {
  const s = String(str || "");
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) {
    out[i] = s.charCodeAt(i) & 0xff;
  }
  return out;
}

function safeBtoa(latin1) {
  return btoa(String(latin1 || ""));
}

function aes256EncryptBlock(input16, rk) {
  const s = new Uint8Array(16);
  for (let i = 0; i < 16; i++) s[i] = input16[i] ^ rk[i];
  const xtime = function (x) {
    return ((x << 1) ^ (x & 0x80 ? 0x1b : 0)) & 0xff;
  };
  for (let round = 1; round <= 14; round++) {
    for (let i = 0; i < 16; i++) s[i] = AES_SBOX[s[i]];
    let t = s[1]; s[1] = s[5]; s[5] = s[9]; s[9] = s[13]; s[13] = t;
    t = s[2]; s[2] = s[10]; s[10] = t;
    t = s[6]; s[6] = s[14]; s[14] = t;
    t = s[15]; s[15] = s[11]; s[11] = s[7]; s[7] = s[3]; s[3] = t;
    if (round < 14) {
      for (let c = 0; c < 4; c++) {
        const i = c * 4;
        const a0 = s[i], a1 = s[i + 1], a2 = s[i + 2], a3 = s[i + 3];
        const xr = a0 ^ a1 ^ a2 ^ a3;
        s[i] ^= xr ^ xtime(a0 ^ a1);
        s[i + 1] ^= xr ^ xtime(a1 ^ a2);
        s[i + 2] ^= xr ^ xtime(a2 ^ a3);
        s[i + 3] ^= xr ^ xtime(a3 ^ a0);
      }
    }
    const off = round * 16;
    for (let i = 0; i < 16; i++) s[i] ^= rk[off + i];
  }
  return s;
}

function aes256CtrXor(dataBytes, key32, iv16) {
  const rk = aes256ExpandKey(key32);
  const counter = new Uint8Array(16);
  counter.set(iv16.subarray(0, 16));
  const out = new Uint8Array(dataBytes.length);
  for (let off = 0; off < dataBytes.length; off += 16) {
    const ks = aes256EncryptBlock(counter, rk);
    const chunkLen = Math.min(16, dataBytes.length - off);
    for (let i = 0; i < chunkLen; i++) {
      out[off + i] = dataBytes[off + i] ^ ks[i];
    }
    for (let i = 15; i >= 0; i--) {
      counter[i] = (counter[i] + 1) & 0xff;
      if (counter[i] !== 0) break;
    }
  }
  return out;
}

function abyssDecryptMedia(latin1Cipher, passStr) {
  const keyBytes = utf8ToBytes(md5Utf8Hex(passStr));
  const plainBytes = aes256CtrXor(
    latin1ToBytes(latin1Cipher),
    keyBytes,
    keyBytes.subarray(0, 16)
  );
  return bytesToUtf8(plainBytes);
}

function abyssEncryptSoraPath(pathStr, sizeNum) {
  const keyBytes = utf8ToBytes(md5AbyssNumberHex(Number(sizeNum)));
  const ct = aes256CtrXor(utf8ToBytes(pathStr), keyBytes, keyBytes.subarray(0, 16));
  const b1 = safeBtoa(bytesToLatin1(ct)).replace(/=+$/g, "");
  return safeBtoa(b1).replace(/=+$/g, "");
}

// ============================================================
// Site HTTP Helpers
// ============================================================

function safeAsciiUrl(rawUrl) {
  const s = String(rawUrl || "").trim();
  if (!s) return "";
  try {
    return encodeURI(decodeURI(s));
  } catch (_) {
    return s.replace(/[^\x20-\x7e]/g, function (ch) {
      return encodeURIComponent(ch);
    });
  }
}

async function fetchText(pathOrUrl, referer) {
  let rawUrl;
  if (/^https?:\/\//i.test(pathOrUrl)) {
    rawUrl = pathOrUrl;
  } else {
    rawUrl = BASE_URL + (pathOrUrl.charAt(0) === "/" ? pathOrUrl : "/" + pathOrUrl);
  }
  const url = safeAsciiUrl(rawUrl);
  const headers = {
    "User-Agent": MOBILE_USER_AGENT,
    Accept: "text/html,application/xhtml+xml,application/json,*/*;q=0.8",
    "Accept-Language": "vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7",
  };
  if (referer) headers.Referer = safeAsciiUrl(referer);
  try {
    const res = await fetch(url, { headers: headers });
    if (!res || !res.ok) {
      return { ok: false, status: (res && res.status) || 0, text: "" };
    }
    const text = await res.text();
    return { ok: true, status: res.status || 200, text: text || "" };
  } catch (_) {
    return { ok: false, status: 0, text: "" };
  }
}

function normalizeBaseUrl(raw) {
  let s = String(raw || "").trim();
  if (!s) return "";
  if (!/^https?:\/\//i.test(s)) {
    s = "https://" + s.replace(/^\/+/, "");
  }
  const m = s.match(/^(https?:\/\/[^\/?#]+)/i);
  if (!m) return "";
  return m[1].replace(/\/+$/, "");
}

async function resolveBaseUrl() {
  try {
    const hub = await fetchText(LINK_HUB_URL);
    if (hub.ok && hub.text) {
      const mUrl =
        hub.text.match(/var\s+WEB_URL\s*=\s*["']([^"']+)["']/i) ||
        hub.text.match(/\bWEB_URL\s*=\s*["']([^"']+)["']/i);
      if (mUrl) {
        const u = normalizeBaseUrl(mUrl[1]);
        if (/^https:\/\//i.test(u)) return u;
      }
      const mDom =
        hub.text.match(/var\s+WEB_DOMAIN\s*=\s*["']([^"']+)["']/i) ||
        hub.text.match(/\bWEB_DOMAIN\s*=\s*["']([^"']+)["']/i);
      if (mDom) {
        const u2 = normalizeBaseUrl(mDom[1]);
        if (/^https:\/\//i.test(u2)) return u2;
      }
    }
  } catch (_) {}
  return DEFAULT_BASE_URL;
}

async function fetchJson(url) {
  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent": MOBILE_USER_AGENT,
        Accept: "application/json,*/*;q=0.8",
      },
    });
    if (!res || !res.ok) return null;
    return await res.json();
  } catch (_) {
    return null;
  }
}

function resolvePosterUrl(rawUrl) {
  const s = String(rawUrl || "").trim();
  if (!s) return "";
  if (/^https?:\/\//i.test(s)) return s;
  if (s.indexOf("//") === 0) return "https:" + s;
  if (s.charAt(0) === "/") return BASE_URL + s;
  return BASE_URL + "/" + s;
}

// ============================================================
// HTML Parsers: Catalog / Search / Detail / Watch
// ============================================================

function seasonMarkerOf(text) {
  const m = foldVietnamese(text || "").match(/\b(?:mua|phan|season)\s*(\d+)\b/);
  return m ? parseInt(m[1], 10) || 0 : 0;
}

function guessCardType(ep, slug, defaultType) {
  const m = String(ep || "").match(/^\s*(\d+)\s*\/\s*(\d+)\s*$/);
  if (m) {
    const total = parseInt(m[2], 10) || 0;
    if (total > 1) return "series";
    return "movie";
  }
  const folded = foldVietnamese(slug || "");
  if (/\b(?:mua|phan|season)\s*\d+\b/.test(folded)) return "series";
  return defaultType === "series" ? "series" : "movie";
}

function parseCards(html, defaultType) {
  const clean = stripComments(html);
  const cards = [];
  const seen = {};
  const artRe = /<article\b[^>]*class="[^"]*grid-item[^"]*"[^>]*>([\s\S]*?)<\/article>/gi;
  let m;
  while ((m = artRe.exec(clean)) !== null) {
    const body = m[1];
    const anchorM = body.match(/<a\b[^>]*class="[^"]*poster[^"]*"[^>]*>/i);
    const anchorTag = anchorM ? anchorM[0] : "";
    const href = attrOf(anchorTag, "href");
    const sm = href.match(/\/phim\/([^\/?#"']+)/i);
    if (!sm) continue;
    const slug = safeDecode(sm[1]).replace(/\/+$/, "");
    if (!slug || seen[slug]) continue;
    seen[slug] = true;

    const titleM = body.match(/<h3\b[^>]*class="[^"]*card-title[^"]*"[^>]*>([\s\S]*?)<\/h3>/i);
    const altM = body.match(/<p\b[^>]*class="[^"]*card-en[^"]*"[^>]*>([\s\S]*?)<\/p>/i);
    const imgM = body.match(/<img\b[^>]*>/i);
    const imgTag = imgM ? imgM[0] : "";

    let poster = attrOf(imgTag, "data-src") || attrOf(imgTag, "src");
    if (!poster) {
      const onerr = attrOf(imgTag, "onerror");
      const om = onerr.match(/src='([^']+)'/) || onerr.match(/src="([^"]+)"/);
      if (om) poster = om[1];
    }
    poster = resolvePosterUrl(poster);

    const ep = attrOf(anchorTag, "data-ep");
    const year = attrOf(anchorTag, "data-year");
    const rate = attrOf(anchorTag, "data-rate");
    const genresRaw = attrOf(anchorTag, "data-genres");
    const genres = genresRaw
      ? genresRaw.split(",").map(function (x) { return x.trim(); }).filter(Boolean)
      : [];
    const title =
      attrOf(anchorTag, "data-title") ||
      stripTags(titleM ? titleM[1] : "") ||
      slug;
    const altTitle = altM ? stripTags(altM[1]) : "";

    cards.push({
      slug: slug,
      title: title,
      altTitle: altTitle,
      ep: ep,
      year: year,
      rate: rate,
      genres: genres,
      desc: attrOf(anchorTag, "data-desc"),
      poster: poster,
      type: guessCardType(ep, slug, defaultType),
    });
  }
  return cards;
}

function cardToMeta(card) {
  const meta = {
    id: "baprang:" + card.slug,
    type: card.type,
    name: card.title,
    posterShape: "poster",
  };
  if (card.poster) meta.poster = card.poster;
  if (card.desc) meta.description = card.desc;
  if (card.year) meta.releaseInfo = card.year;
  if (card.genres && card.genres.length) meta.genres = card.genres;
  if (/^\d+(?:\.\d+)?$/.test(card.rate || "")) meta.imdbRating = card.rate;
  return meta;
}

function extractDlValue(clean, label) {
  const re = new RegExp(
    "<dt[^>]*>\\s*" + label + "\\s*:?\\s*<\\/dt>\\s*<dd[^>]*>([\\s\\S]*?)<\\/dd>",
    "i"
  );
  const m = clean.match(re);
  return m ? stripTags(m[1]) : "";
}

function toSitePath(href) {
  const h = decodeHtml(String(href || "")).trim();
  if (!h || h === "#" || /^javascript:/i.test(h)) return "";
  if (/^https?:\/\//i.test(h)) {
    const m = h.match(/^https?:\/\/[^\/]+(\/.*)?$/i);
    return m ? (m[1] || "/") : "/";
  }
  return h.charAt(0) === "/" ? h : "/" + h;
}

function mapStremioStatus(raw, isSeries, episodeCount, numberOfEpisodes) {
  const folded = foldVietnamese(raw || "");
  if (/sap chieu|sap ra mat|trailer|coming soon|upcoming/.test(folded)) {
    return "Planned";
  }
  let cur = 0;
  let total = 0;
  const m = String(raw || "").match(/(\d+)\s*\/\s*(\d+)/);
  if (m) {
    cur = parseInt(m[1], 10) || 0;
    total = parseInt(m[2], 10) || 0;
  }
  if (!total && numberOfEpisodes > 0) total = numberOfEpisodes;
  if (!cur && episodeCount > 0) cur = episodeCount;
  if (isSeries) {
    if (total > 0 && cur >= total) return "Ended";
    return "Continuing";
  }
  return "Released";
}

function parseDetailPage(html, slug) {
  const clean = stripComments(html);
  const detail = {
    slug: slug,
    title: "",
    altTitle: "",
    description: "",
    poster: "",
    year: "",
    rating: "",
    statusRaw: "",
    genres: [],
    country: "",
    isSeries: false,
    episodes: [],
    primaryHrefs: [],
    movieWatchPath: "",
    seriesWatchPath: "",
    numberOfEpisodes: 0,
  };

  let ldNode = null;
  const ldRe = /<script\b[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi;
  let lm;
  while ((lm = ldRe.exec(clean)) !== null) {
    try {
      const parsed = JSON.parse(lm[1].trim());
      const nodes = Array.isArray(parsed)
        ? parsed
        : parsed && Array.isArray(parsed["@graph"])
          ? parsed["@graph"]
          : [parsed];
      for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i];
        const nodeType = node && node["@type"] ? String(node["@type"]) : "";
        if (/TVSeries|Movie/i.test(nodeType)) {
          ldNode = node;
          break;
        }
      }
      if (ldNode) break;
    } catch (_) {}
  }

  const ldEpisodes = {};
  if (ldNode) {
    const ldType = String(ldNode["@type"] || "");
    detail.isSeries = /TVSeries/i.test(ldType);
    if (ldNode.name) detail.title = decodeHtml(String(ldNode.name));
    if (ldNode.alternateName) {
      if (Array.isArray(ldNode.alternateName) && ldNode.alternateName.length) {
        detail.altTitle = decodeHtml(String(ldNode.alternateName[0] || ""));
      } else if (typeof ldNode.alternateName === "string") {
        detail.altTitle = decodeHtml(ldNode.alternateName);
      }
    }
    if (ldNode.description) detail.description = decodeHtml(String(ldNode.description));
    if (ldNode.image) {
      if (typeof ldNode.image === "string") detail.poster = ldNode.image;
      else if (Array.isArray(ldNode.image) && ldNode.image.length) {
        detail.poster = typeof ldNode.image[0] === "string" ? ldNode.image[0] : "";
      } else if (ldNode.image.url) {
        detail.poster = String(ldNode.image.url);
      }
    }
    const ym = String(ldNode.datePublished || "").match(/(19|20)\d{2}/);
    if (ym) detail.year = ym[0];
    if (ldNode.numberOfEpisodes) {
      detail.numberOfEpisodes = parseInt(String(ldNode.numberOfEpisodes), 10) || 0;
    }
    if (Array.isArray(ldNode.episode)) {
      for (let i = 0; i < ldNode.episode.length; i++) {
        const ep = ldNode.episode[i] || {};
        let num = parseInt(String(ep.episodeNumber || "0"), 10) || 0;
        if (!num && ep.url) {
          const um = String(ep.url).match(/\/tap-(\d+)(?:[/?#]|$)/i);
          if (um) num = parseInt(um[1], 10) || 0;
        }
        if (num > 0) ldEpisodes[num] = true;
      }
    }
  }

  // HTML title / alt title
  const h1M = clean.match(/<h1\b[^>]*id="fd-title"[^>]*>([\s\S]*?)<\/h1>/i) ||
    clean.match(/<h1\b[^>]*class="[^"]*fd-title[^"]*"[^>]*>([\s\S]*?)<\/h1>/i);
  if (h1M) {
    const t = stripTags(h1M[1]);
    if (t) detail.title = t;
  }
  const h2M = clean.match(/<h2\b[^>]*class="[^"]*fd-alt[^"]*"[^>]*>([\s\S]*?)<\/h2>/i);
  if (h2M) {
    const t = stripTags(h2M[1]);
    if (t) detail.altTitle = t;
  }

  // HTML description (usually fuller than JSON-LD)
  const descM = clean.match(/<p\b[^>]*itemprop="description"[^>]*>([\s\S]*?)<\/p>/i);
  if (descM) {
    const t = stripTags(descM[1]);
    if (t) detail.description = t;
  }

  // Poster fallback
  if (!detail.poster) {
    const ogM = clean.match(/<meta\b[^>]*property="og:image"[^>]*content="([^"]+)"/i);
    if (ogM) detail.poster = decodeHtml(ogM[1]);
  }
  if (!detail.poster) {
    const postM = clean.match(/<a\b[^>]*class="[^"]*fd-poster[^"]*"[^>]*>[\s\S]*?<img\b[^>]*src="([^"]+)"/i);
    if (postM) detail.poster = decodeHtml(postM[1]);
  }
  detail.poster = resolvePosterUrl(detail.poster);

  // dl meta
  detail.statusRaw = extractDlValue(clean, "Trạng thái");
  const yearDl = extractDlValue(clean, "Năm");
  if (yearDl) {
    const y2 = yearDl.match(/(19|20)\d{2}/);
    if (y2) detail.year = y2[0];
  }
  if (!detail.year) {
    const timeM = clean.match(/<time\b[^>]*datetime="([^"]+)"/i);
    if (timeM) {
      const y3 = timeM[1].match(/(19|20)\d{2}/);
      if (y3) detail.year = y3[0];
    }
  }
  const genreDl = extractDlValue(clean, "Thể loại");
  if (genreDl) {
    detail.genres = genreDl.split(",").map(function (x) { return x.trim(); }).filter(Boolean);
  }
  detail.country = extractDlValue(clean, "Quốc gia");

  // Rating
  const rateM = clean.match(/<span\b[^>]*itemprop="ratingValue"[^>]*>([\s\S]*?)<\/span>/i);
  if (rateM) {
    const r = stripTags(rateM[1]);
    if (/^\d+(?:\.\d+)?$/.test(r)) detail.rating = r;
  }

  // Anchors: primary buttons + episode links
  const htmlEpisodes = {};
  const anchorRe = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let am;
  while ((am = anchorRe.exec(clean)) !== null) {
    const attrs = am[1] || "";
    const cls = attrOf(attrs, "class");
    const href = attrOf(attrs, "href");
    if (!href) continue;
    if (/\bfd-btn-primary\b/.test(cls)) {
      if (href !== "#" && !/^javascript:/i.test(href)) {
        detail.primaryHrefs.push(href);
      }
    }
    if (/\bfd-ep\b/.test(cls)) {
      const em = href.match(/\/tap-(\d+)(?:[/?#]|$)/i);
      if (em) {
        const num = parseInt(em[1], 10) || 0;
        if (num > 0) htmlEpisodes[num] = true;
      }
    }
  }

  const epMap = {};
  let epKey;
  for (epKey in htmlEpisodes) {
    if (Object.prototype.hasOwnProperty.call(htmlEpisodes, epKey)) epMap[epKey] = true;
  }
  for (epKey in ldEpisodes) {
    if (Object.prototype.hasOwnProperty.call(ldEpisodes, epKey)) epMap[epKey] = true;
  }
  const eps = [];
  for (epKey in epMap) {
    if (Object.prototype.hasOwnProperty.call(epMap, epKey)) eps.push(parseInt(epKey, 10));
  }
  eps.sort(function (a, b) { return a - b; });
  detail.episodes = eps;

  if (!ldNode) detail.isSeries = eps.length > 0;

  for (let i = 0; i < detail.primaryHrefs.length; i++) {
    const p = toSitePath(detail.primaryHrefs[i]);
    if (!p) continue;
    if (!detail.movieWatchPath && /\/tap-full(?:[/?#]|$)/i.test(p)) {
      detail.movieWatchPath = p;
    }
    if (!detail.seriesWatchPath && /\/tap-\d+(?:[/?#]|$)/i.test(p)) {
      detail.seriesWatchPath = p;
    }
  }
  if (!detail.movieWatchPath && detail.primaryHrefs.length) {
    for (let j = 0; j < detail.primaryHrefs.length; j++) {
      const p2 = toSitePath(detail.primaryHrefs[j]);
      if (p2 && !/xem-online/i.test(p2)) {
        detail.movieWatchPath = p2;
        break;
      }
    }
  }

  if (!detail.title) detail.title = slug;
  return detail;
}

function parseWatchPage(html) {
  const clean = stripComments(html);
  const titleM = clean.match(/<h1\b[^>]*class="[^"]*vp-title[^"]*"[^>]*>([\s\S]*?)<\/h1>/i);
  const audioM = clean.match(/<li\b[^>]*class="[^"]*vp-b-ep[^"]*"[^>]*>([\s\S]*?)<\/li>/i);
  return {
    title: titleM ? stripTags(titleM[1]) : "",
    audioLabel: audioM ? stripTags(audioM[1]) : "",
    payloads: extractDecryptCalls(clean),
  };
}

function extractDecryptCalls(text) {
  const clean = stripComments(text);
  const out = [];
  const re = /CryptoJSAesDecrypt\(\s*(['"])([^'"]+)\1\s*,\s*`([\s\S]*?)`\s*\)/g;
  let m;
  while ((m = re.exec(clean)) !== null) {
    out.push({ passphrase: m[2], data: m[3] });
  }
  return out;
}

function extractUrls(text) {
  const t = String(text || "").replace(/\\\//g, "/");
  const out = [];
  const re = /https?:\/\/[^\s"'`<>\\]+/gi;
  let m;
  while ((m = re.exec(t)) !== null) {
    const u = m[0].replace(/[),.;]+$/, "");
    if (out.indexOf(u) === -1) out.push(u);
  }
  return out;
}

// ============================================================
// Stream Resolution (watch -> CryptoJS decrypt -> vpm -> multi-source)
// ============================================================

function formatByteSize(bytes) {
  const n = Number(bytes) || 0;
  if (n <= 0) return "";
  if (n >= 1024 * 1024 * 1024) return (n / (1024 * 1024 * 1024)).toFixed(2) + " GB";
  return Math.round(n / (1024 * 1024)) + " MB";
}

function hostOfUrl(url) {
  const m = String(url || "").match(/^https?:\/\/([^\/?#]+)/i);
  return m ? m[1].toLowerCase() : "";
}

function sourceNameForM3u8(url) {
  if (/motchill/i.test(url)) return "Motchill";
  if (/rophim/i.test(url)) return "Rophim";
  if (/loadvid/i.test(url)) return "LoadVid";
  const h = hostOfUrl(url).replace(/^www\./i, "");
  const first = h.split(".")[0] || "";
  return first ? first.charAt(0).toUpperCase() + first.slice(1) : "Server";
}

function originOfUrl(url) {
  const m = String(url || "").match(/^(https?:\/\/[^\/?#]+)/i);
  return m ? m[1] : "";
}

function buildHlsRequestHeaders(streamUrl, pageMeta, sourceName, playerOrigins) {
  const headers = {
    "User-Agent": MOBILE_USER_AGENT,
    "Accept-Language": "vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7",
  };
  const streamOrigin = originOfUrl(streamUrl);
  const playerPageUrl =
    pageMeta && pageMeta.playerPageUrl ? String(pageMeta.playerPageUrl) : "";
  const pageKind = (pageMeta && pageMeta.playerPageKind) || "";
  let pageOrigin = originOfUrl(playerPageUrl);
  if (!pageOrigin && playerOrigins && pageKind) pageOrigin = playerOrigins[pageKind] || "";
  const sameOrigin =
    pageOrigin && streamOrigin && pageOrigin.toLowerCase() === streamOrigin.toLowerCase();

  let referer = "";
  let origin = "";
  if (sameOrigin) {
    // Same-origin HLS request (e.g. Motchill play2.php -> pmm2/*.m3u8):
    // browser sends the exact player page as Referer and no Origin header.
    referer = playerPageUrl || pageOrigin + "/";
  } else if (pageOrigin) {
    // Cross-origin HLS request (e.g. Rophim play5.php on Motchill -> player.rophim12.com):
    // browser applies strict-origin-when-cross-origin plus CORS Origin.
    referer = pageOrigin + "/";
    origin = pageOrigin;
  } else if (sourceName === "Motchill" && streamOrigin) {
    referer = streamOrigin + "/";
  } else {
    referer = BASE_URL + "/";
  }

  headers.Referer = safeAsciiUrl(referer);
  if (origin) headers.Origin = safeAsciiUrl(origin);
  return headers;
}

function buildHlsStreamCard(
  streamUrl,
  detail,
  metaInfo,
  audioLabel,
  sourceName,
  requestHeaders
) {
  const headers = {};
  const provided = requestHeaders || {};
  for (const hk in provided) {
    if (Object.prototype.hasOwnProperty.call(provided, hk)) headers[hk] = provided[hk];
  }
  if (!headers["User-Agent"]) headers["User-Agent"] = MOBILE_USER_AGENT;
  if (!headers.Referer) headers.Referer = BASE_URL + "/";
  const label = audioLabel || metaInfo.audioFallback || "";
  const titleLine = metaInfo.displayTitle || detail.title || "";
  const srcName = sourceName || "Server";
  const key = srcName.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const subLine = (label ? label + " • " : "") + "FHD • HLS • " + srcName;
  return {
    name: "Nothing-P • Baprang\n" + srcName + " HLS",
    title: titleLine + "\n" + subLine,
    url: streamUrl,
    type: "hls",
    behaviorHints: {
      notWebReady: false,
      bingeGroup: "baprang-" + (metaInfo.slug || detail.slug || "") + "-" + key,
      filename: key + ".m3u8",
      proxyHeaders: {
        request: headers,
      },
      localProxy: {
        enabled: true,
        mode: "hls-rewrite",
        autoUnwrapTs: true,
        headers: headers,
      },
    },
  };
}

function buildAbyssStreamCard(streamUrl, detail, metaInfo, audioLabel, src, localProxyHint) {
  const headers = {
    "User-Agent": MOBILE_USER_AGENT,
    Referer: "https://abysscdn.com/",
  };
  const qual = String(src.label || "HD");
  const codec = String(src.codec || "h264").toUpperCase();
  const sizeStr = formatByteSize(src.size);
  const label = audioLabel || metaInfo.audioFallback || "";
  const titleLine = metaInfo.displayTitle || detail.title || "";
  const key = "abyss-" + qual.toLowerCase();
  const subLine =
    (label ? label + " • " : "") +
    qual +
    " • MP4 " +
    codec +
    (sizeStr ? " • " + sizeStr : "") +
    " • Abyss";
  return {
    name: "Nothing-P • Baprang\nAbyss " + qual,
    title: titleLine + "\n" + subLine,
    url: streamUrl,
    type: "mp4",
    behaviorHints: {
      notWebReady: true,
      bingeGroup: "baprang-" + (metaInfo.slug || detail.slug || "") + "-" + key,
      filename: key + ".mp4",
      proxyHeaders: {
        request: headers,
      },
      localProxy: localProxyHint || {
        enabled: true,
        mode: "http-headers",
        contentType: "video/mp4",
        headers: headers,
      },
    },
  };
}

function buildLoadVidStreamCard(streamUrl, detail, metaInfo, audioLabel) {
  const label = audioLabel || metaInfo.audioFallback || "";
  const titleLine = metaInfo.displayTitle || detail.title || "";
  const subLine = (label ? label + " • " : "") + "HLS • LoadVid";
  return {
    name: "Nothing-P • Baprang\nLoadVid HLS",
    title: titleLine + "\n" + subLine,
    url: streamUrl,
    type: "hls",
    behaviorHints: {
      notWebReady: false,
      bingeGroup: "baprang-" + (metaInfo.slug || detail.slug || "") + "-loadvid",
      filename: "loadvid.m3u8",
    },
  };
}

function resolveUrlAgainst(baseUrl, refUrl) {
  const ref = String(refUrl || "").trim();
  if (!ref) return "";
  if (/^https?:\/\//i.test(ref)) return ref;
  try {
    return new URL(ref, baseUrl).toString();
  } catch (_) {
    const originMatch = String(baseUrl || "").match(/^(https?:\/\/[^\/?#]+)/i);
    if (!originMatch) return "";
    if (ref.charAt(0) === "/") return originMatch[1] + ref;
    return originMatch[1] + "/" + ref;
  }
}

function firstPlaylistVariantUrl(playlistUrl, text) {
  const lines = String(text || "").split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (line && line.charAt(0) !== "#") {
      return resolveUrlAgainst(playlistUrl, line);
    }
  }
  return "";
}

function looksLikeAdPlaylist(text) {
  const lines = String(text || "").split(/\r?\n/);
  let total = 0;
  let ad = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.charAt(0) === "#") continue;
    total++;
    if (/tiktokcdn\.com\/ad-site|ad-site-i18n|~tplv-[^\/?#]*\.image(?:$|[?#])/i.test(line)) {
      ad++;
    }
  }
  return total > 0 && ad === total;
}

async function inspectHlsPlaylist(playlistUrl, requestHeaders, depth) {
  try {
    const headers = {
      "User-Agent": MOBILE_USER_AGENT,
      Accept: "application/vnd.apple.mpegurl,*/*;q=0.8",
    };
    const provided = requestHeaders || {};
    for (const hk in provided) {
      if (Object.prototype.hasOwnProperty.call(provided, hk)) headers[hk] = provided[hk];
    }
    if (!headers.Referer) headers.Referer = BASE_URL + "/";
    const res = await fetch(playlistUrl, { headers: headers });
    if (!res || !res.ok) {
      return { usable: false, reason: "http_" + ((res && res.status) || 0) };
    }
    const text = await res.text();
    if (!text || text.indexOf("#EXTM3U") === -1) {
      return { usable: false, reason: "not_m3u8" };
    }
    const d = depth || 0;
    if (/#EXT-X-STREAM-INF/i.test(text)) {
      if (d >= 2) return { usable: true, reason: "master" };
      const variantUrl = firstPlaylistVariantUrl(playlistUrl, text);
      if (!variantUrl) return { usable: false, reason: "no_variant" };
      return await inspectHlsPlaylist(variantUrl, requestHeaders, d + 1);
    }
    const lines = text.split(/\r?\n/);
    let segmentCount = 0;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (line && line.charAt(0) !== "#") segmentCount++;
    }
    if (!segmentCount) return { usable: false, reason: "no_segments" };
    if (looksLikeAdPlaylist(text)) return { usable: false, reason: "ad_playlist" };
    return { usable: true, reason: "ok" };
  } catch (_) {
    return { usable: false, reason: "fetch_error" };
  }
}

function addM3u8Candidate(list, rawUrl) {
  const s = decodeHtml(String(rawUrl || "").trim()).replace(/\\\//g, "/");
  if (!/^https?:\/\//i.test(s)) return;
  if (!/\.m3u8(?:$|[?#])/i.test(s)) return;
  if (list.indexOf(s) === -1) list.push(s);
}

function decodeHashCandidate(token, list, meta, pageUrl) {
  try {
    const cleanTok = safeDecode(String(token || "")).trim();
    if (!cleanTok) return;
    const decoded = bytesToUtf8(base64ToBytes(cleanTok)).trim();
    if (!/^https?:\/\//i.test(decoded)) return;
    addM3u8Candidate(list, decoded);
    if (meta && pageUrl && /\.m3u8(?:$|[?#])/i.test(decoded)) {
      meta[decoded] = meta[decoded] || {};
      if (!meta[decoded].playerPageUrl) meta[decoded].playerPageUrl = pageUrl;
      if (!meta[decoded].playerPageKind) {
        if (/play2\.php/i.test(pageUrl)) meta[decoded].playerPageKind = "play2";
        else if (/play5\.php/i.test(pageUrl)) meta[decoded].playerPageKind = "play5";
      }
    }
  } catch (_) {}
}

function collectHashParams(text, list) {
  const re = /[?&]hash=([A-Za-z0-9_\-=%]+)/gi;
  let m;
  while ((m = re.exec(String(text || ""))) !== null) {
    decodeHashCandidate(m[1], list);
  }
}

function collectPlayerPageLinks(text, list, meta, origins) {
  const clean = String(text || "").replace(/\\\//g, "/");
  const re = /https?:\/\/[^\s"'<>\\]+\/(play[25])\.php\?[^\s"'<>\\]+/gi;
  let m;
  while ((m = re.exec(clean)) !== null) {
    const pageUrl = decodeHtml(m[0]).replace(/&amp;/g, "&");
    const kind = String(m[1] || "").toLowerCase();
    const pageOrigin = originOfUrl(pageUrl);
    if (origins && pageOrigin && !origins[kind]) origins[kind] = pageOrigin;
    const hm = pageUrl.match(/[?&]hash=([A-Za-z0-9_\-=%]+)/i);
    if (!hm) continue;
    try {
      const cleanTok = safeDecode(hm[1]).trim();
      const decoded = bytesToUtf8(base64ToBytes(cleanTok)).trim();
      if (!/^https?:\/\//i.test(decoded)) continue;
      addM3u8Candidate(list, decoded);
      if (meta && /\.m3u8(?:$|[?#])/i.test(decoded)) {
        meta[decoded] = meta[decoded] || {};
        if (!meta[decoded].playerPageUrl) meta[decoded].playerPageUrl = pageUrl;
        if (!meta[decoded].playerPageKind) meta[decoded].playerPageKind = kind;
      }
    } catch (_) {}
  }
}

function extractCookieByName(setCookieHeader, name) {
  const re = new RegExp("(?:^|,\\s*)" + name + "=([^;,\\s]+)");
  const m = String(setCookieHeader || "").match(re);
  return m ? m[1] : "";
}

function extractLoadVidCookies(setCookieHeader) {
  const names = ["XSRF-TOKEN", "prisave_session", "loadvid_session"];
  const pairs = [];
  for (let i = 0; i < names.length; i++) {
    const val = extractCookieByName(setCookieHeader, names[i]);
    if (val) pairs.push(names[i] + "=" + val);
  }
  return pairs.join("; ");
}

async function resolveAbyssStreams(providerUrl, detail, metaInfo, audioLabel, watchUrl) {
  const out = [];
  try {
    let pageRes = await fetchText(providerUrl, watchUrl || BASE_URL + "/");
    if ((!pageRes.ok || !pageRes.text) && watchUrl) {
      pageRes = await fetchText(providerUrl, BASE_URL + "/");
    }
    if (!pageRes.ok || !pageRes.text) return out;

    const dm = pageRes.text.match(/datas\s*=\s*"([^"]+)"/);
    if (!dm || !dm[1]) return out;

    const datas = JSON.parse(atob(dm[1]));
    const mediaJson = abyssDecryptMedia(
      datas.media,
      datas.user_id + ":" + datas.slug + ":" + datas.md5_id
    );
    const media = JSON.parse(mediaJson);
    const mp4 = media && media.mp4;
    if (!mp4 || !Array.isArray(mp4.sources)) return out;

    const domains = Array.isArray(mp4.domains) ? mp4.domains : [];
    if (!domains.length) return out;
    const fristDatas = Array.isArray(mp4.fristDatas) ? mp4.fristDatas : [];

    const isR2Source = function (src) {
      return Boolean(
        src &&
          src.url &&
          src.path &&
          Number(src.partSize) > 0 &&
          /^https?:\/\//i.test(String(src.url))
      );
    };

    const findFristData = function (src) {
      if (!src) return null;
      for (let i = 0; i < fristDatas.length; i++) {
        const f = fristDatas[i];
        if (!f || !f.url || !f.partSize) continue;
        if (Number(f.size) !== Number(src.size)) continue;
        if (Number(f.res_id) !== Number(src.res_id)) continue;
        if (
          f.codec &&
          src.codec &&
          String(f.codec).toLowerCase() !== String(src.codec).toLowerCase()
        ) {
          continue;
        }
        return f;
      }
      return null;
    };

    const sources = mp4.sources.slice().sort(function (a, b) {
      const qa = parseInt(String((a && a.label) || "0"), 10) || 0;
      const qb = parseInt(String((b && b.label) || "0"), 10) || 0;
      if (qb !== qa) return qb - qa;
      const sa = isR2Source(a) ? 2 : findFristData(a) ? 1 : 0;
      const sb = isR2Source(b) ? 2 : findFristData(b) ? 1 : 0;
      return sb - sa;
    });

    const seenLabels = {};
    for (let i = 0; i < sources.length && out.length < 3; i++) {
      const src = sources[i];
      if (!src || !src.size || src.res_id == null) continue;
      if (src.status === false) continue;
      const qNum = parseInt(String(src.label || ""), 10);
      if (isNaN(qNum) || qNum < 1080) continue;
      const lblKey = String(src.label || "HD").toLowerCase();
      if (seenLabels[lblKey]) continue;
      seenLabels[lblKey] = true;

      const isR2 = isR2Source(src);
      const sub = String(src.sub || "");
      let dom = "";
      for (let d = 0; d < domains.length; d++) {
        if (sub && String(domains[d]).indexOf(sub) !== -1) {
          dom = String(domains[d]);
          break;
        }
      }
      if (!dom) dom = String(domains[0] || "");
      if (!isR2 && !dom) continue;
      const fallbackDom =
        dom || String(src.url).replace(/^https?:\/\//i, "").split("/")[0];

      const urlPath =
        "/mp4/" + datas.md5_id + "/" + src.res_id + "/" + src.size + "?v=" + datas.slug;
      const enc = abyssEncryptSoraPath(urlPath, src.size);
      const mp4Url = "https://" + fallbackDom + "/sora/" + src.size + "/" + enc;

      const proxyHeaders = {
        "User-Agent": MOBILE_USER_AGENT,
        Referer: "https://abysscdn.com/",
      };
      let hint;
      if (isR2) {
        const r2Base =
          String(src.url).replace(/\/+$/, "") +
          "/" +
          String(src.path).replace(/^\/+/, "");
        const r2File = String(src.path).split("/").pop() || "";
        hint = {
          enabled: true,
          mode: "abyss-cdn",
          abyssType: "r2",
          totalSize: Number(src.size),
          partSize: Number(src.partSize),
          baseUrl: r2Base,
          headDecryptKey: r2File,
          contentType: "video/mp4",
          headers: proxyHeaders,
        };
      } else {
        hint = {
          enabled: true,
          mode: "abyss-cdn",
          abyssType: "chunk",
          totalSize: Number(src.size),
          partSize: 2097152,
          baseUrl: "https://" + dom,
          abyssMd5Id: String(datas.md5_id),
          abyssResId: Number(src.res_id),
          contentType: "video/mp4",
          headers: proxyHeaders,
        };
        const fd = findFristData(src);
        if (fd) {
          hint.firstDataUrl = String(fd.url);
          hint.firstDataSize = Number(fd.partSize);
        }
      }

      out.push(buildAbyssStreamCard(mp4Url, detail, metaInfo, audioLabel, src, hint));
    }
  } catch (_) {}
  return out;
}

async function resolveLoadVidStreams(pageUrl, watchUrl, detail, metaInfo, audioLabel) {
  const out = [];
  try {
    const res = await fetch(pageUrl, {
      headers: {
        "User-Agent": MOBILE_USER_AGENT,
        Accept: "text/html,application/xhtml+xml,*/*;q=0.8",
        Referer: watchUrl || BASE_URL + "/",
      },
    });
    if (!res || !res.ok) return out;
    const html = await res.text();

    const directMatch = html.match(/videoUrl:\s*'([^']+)'/);
    if (directMatch && directMatch[1] && /\.m3u8/i.test(directMatch[1])) {
      out.push(buildLoadVidStreamCard(directMatch[1], detail, metaInfo, audioLabel));
      return out;
    }

    const csrfM = html.match(/name="csrf-token"\s+content="([^"]+)"/i);
    const tokenM = html.match(/videoToken:\s*'([^']+)'/);
    const hashM = html.match(/videoHash:\s*'([^']+)'/);
    if (!csrfM || !tokenM || !hashM) return out;

    const cookies = extractLoadVidCookies(res.headers.get("set-cookie") || "");
    const r2 = await fetch("https://cdn.loadvid.com/videos/resolve-token", {
      method: "POST",
      headers: {
        "User-Agent": MOBILE_USER_AGENT,
        "Content-Type": "application/json",
        "X-CSRF-TOKEN": csrfM[1],
        Accept: "application/vnd.apple.mpegurl,*/*",
        Origin: "https://cdn.loadvid.com",
        Referer: pageUrl,
        Cookie: cookies,
      },
      body: JSON.stringify({ token: tokenM[1], hash: hashM[1] }),
    });
    if (!r2 || !r2.ok) return out;
    const m3u8Text = await r2.text();
    if (!m3u8Text || m3u8Text.indexOf("#EXTM3U") === -1) return out;

    const dataUrl =
      "data:application/vnd.apple.mpegurl;base64," +
      safeBtoa(bytesToLatin1(utf8ToBytes(m3u8Text)));
    out.push(buildLoadVidStreamCard(dataUrl, detail, metaInfo, audioLabel));
  } catch (_) {}
  return out;
}

async function resolveStreamsFromWatch(watchPath, detail, metaInfo) {
  let watchUrl;
  if (/^https?:\/\//i.test(watchPath)) watchUrl = watchPath;
  else watchUrl = BASE_URL + (watchPath.charAt(0) === "/" ? watchPath : "/" + watchPath);

  const wRes = await fetchText(watchUrl, BASE_URL + "/");
  if (!wRes.ok || !wRes.text) return [];

  const watch = parseWatchPage(wRes.text);
  const audioLabel = watch.audioLabel || metaInfo.audioFallback || "";

  const m3u8Candidates = [];
  const hlsMetaByUrl = {};
  const playerOrigins = {};
  const abyssCandidates = [];
  const loadvidCandidates = [];
  const playerPages = [];
  const seenPages = {};
  const seenAbyss = {};
  const seenLoadVid = {};

  function classifyUrl(raw) {
    const s = decodeHtml(String(raw || "").trim()).replace(/\\\//g, "/");
    if (!/^https?:\/\//i.test(s)) return;
    if (/\.m3u8(?:$|[?#])/i.test(s)) {
      addM3u8Candidate(m3u8Candidates, s);
      return;
    }
    if (/abyss/i.test(s)) {
      if (!seenAbyss[s]) {
        seenAbyss[s] = true;
        abyssCandidates.push(s);
      }
      return;
    }
    if (/cdn\.loadvid\.com\/videos\/play\//i.test(s)) {
      if (!seenLoadVid[s]) {
        seenLoadVid[s] = true;
        loadvidCandidates.push(s);
      }
      return;
    }
    const hm = s.match(/[?&]hash=([A-Za-z0-9_\-=%]+)/i);
    if (hm) {
      decodeHashCandidate(hm[1], m3u8Candidates, hlsMetaByUrl, s);
      if (/play2\.php/i.test(s)) return;
    }
    if (/vpm\.php|play2\.php/i.test(s)) {
      if (!seenPages[s]) {
        seenPages[s] = true;
        playerPages.push(s);
      }
    }
  }

  // 1. Decrypt active CryptoJSAesDecrypt(...) payload(s) on watch page
  const watchCalls = watch.payloads.slice(0, 6);
  for (let i = 0; i < watchCalls.length; i++) {
    try {
      const plain = cryptoJsAesDecrypt(watchCalls[i].passphrase, watchCalls[i].data);
      const urls = extractUrls(plain);
      for (let j = 0; j < urls.length; j++) classifyUrl(urls[j]);
    } catch (_) {}
  }

  // 2. Fetch intermediate player pages (vpm.php / play2.php) with watch URL as Referer
  for (let p = 0; p < playerPages.length && p < 4; p++) {
    const pageUrl = playerPages[p];
    const pageRes = await fetchText(pageUrl, watchUrl);
    if (!pageRes.ok || !pageRes.text) continue;
    const clean = stripComments(pageRes.text);

    // Associate play2.php/play5.php player pages with their decoded m3u8 URLs
    // so HLS requests can mirror the browser's Referer/Origin per source.
    collectPlayerPageLinks(clean, m3u8Candidates, hlsMetaByUrl, playerOrigins);

    // Raw hash=<base64> values (direct m3u8 URLs)
    collectHashParams(clean, m3u8Candidates);

    // LoadVid embed URLs are usually plain text in vpm
    const lvRe = /https?:\/\/cdn\.loadvid\.com\/videos\/play\/[A-Za-z0-9_-]+/gi;
    let lm;
    while ((lm = lvRe.exec(clean)) !== null) classifyUrl(lm[0]);

    // Inline encrypted payloads (Encrypt/Encrypt5 -> play2, Encrypt6 -> Abyss)
    const pCalls = extractDecryptCalls(clean);
    for (let c = 0; c < pCalls.length && c < 8; c++) {
      try {
        const plain2 = cryptoJsAesDecrypt(pCalls[c].passphrase, pCalls[c].data);
        const urls2 = extractUrls(plain2);
        for (let u = 0; u < urls2.length; u++) classifyUrl(urls2[u]);
      } catch (_) {}
    }
  }

  const streams = [];
  const seenStreamUrls = {};

  // 3. HLS sources (Motchill, Rophim, ...), one card per server.
  // Validate playlists concurrently with Abyss/LoadVid resolution and drop
  // ad-only placeholder playlists (e.g. tiktokcdn ad-site .image segments).
  const seenHlsSources = {};
  const hlsCandidates = [];
  for (let a = 0; a < m3u8Candidates.length; a++) {
    const url = m3u8Candidates[a];
    if (seenStreamUrls[url]) continue;
    const sourceName = sourceNameForM3u8(url);
    const sourceKey = sourceName.toLowerCase();
    if (seenHlsSources[sourceKey]) continue;
    seenHlsSources[sourceKey] = true;
    seenStreamUrls[url] = true;
    const pageMeta = hlsMetaByUrl[url] || null;
    const headers = buildHlsRequestHeaders(url, pageMeta, sourceName, playerOrigins);
    hlsCandidates.push({ url: url, sourceName: sourceName, headers: headers });
  }
  const hlsChecks = hlsCandidates.map(function (cand) {
    return inspectHlsPlaylist(cand.url, cand.headers, 0);
  });

  // 4. AbyssCDN MP4 sources (1080p+)
  const abyssStreams = [];
  for (let b = 0; b < abyssCandidates.length && b < 2; b++) {
    const cards = await resolveAbyssStreams(
      abyssCandidates[b],
      detail,
      metaInfo,
      audioLabel,
      watchUrl
    );
    for (let k = 0; k < cards.length; k++) {
      if (seenStreamUrls[cards[k].url]) continue;
      seenStreamUrls[cards[k].url] = true;
      abyssStreams.push(cards[k]);
    }
  }

  // 5. LoadVid HLS (POST resolve-token -> data: manifest)
  const loadVidStreams = [];
  for (let c = 0; c < loadvidCandidates.length && c < 2; c++) {
    const cards = await resolveLoadVidStreams(
      loadvidCandidates[c],
      watchUrl,
      detail,
      metaInfo,
      audioLabel
    );
    for (let k2 = 0; k2 < cards.length; k2++) {
      if (seenStreamUrls[cards[k2].url]) continue;
      seenStreamUrls[cards[k2].url] = true;
      loadVidStreams.push(cards[k2]);
    }
  }

  const hlsResults = await Promise.all(hlsChecks);
  for (let h = 0; h < hlsCandidates.length; h++) {
    if (hlsResults[h] && hlsResults[h].usable) {
      streams.push(
        buildHlsStreamCard(
          hlsCandidates[h].url,
          detail,
          metaInfo,
          audioLabel,
          hlsCandidates[h].sourceName,
          hlsCandidates[h].headers
        )
      );
    }
  }
  for (let x = 0; x < abyssStreams.length; x++) streams.push(abyssStreams[x]);
  for (let y = 0; y < loadVidStreams.length; y++) streams.push(loadVidStreams[y]);

  return streams;
}

// ============================================================
// Cross-Addon TMDB / IMDb Resolution with Identity Hard-Gate
// ============================================================

function getTmdbKeys(env) {
  const keys = [];
  const p = env && env.tmdbPrimaryKey;
  const f = env && env.tmdbFallbackKey;
  if (p && String(p).trim()) keys.push(String(p).trim());
  if (f && String(f).trim()) {
    const fs = String(f).trim();
    if (keys.indexOf(fs) === -1) keys.push(fs);
  }
  return keys;
}

function getTmdbBase(env) {
  return String((env && env.tmdbBaseUrl) || DEFAULT_TMDB_BASE).replace(/\/+$/, "");
}

async function fetchTmdbSeasonYear(base, key, tvId, seasonNum) {
  if (!tvId || !seasonNum) return "";
  const sd = await fetchJson(
    base +
      "/tv/" +
      encodeURIComponent(String(tvId)) +
      "/season/" +
      encodeURIComponent(String(seasonNum)) +
      "?api_key=" +
      encodeURIComponent(key) +
      "&language=vi-VN"
  );
  if (sd && sd.air_date) {
    const ym = String(sd.air_date).match(/(19|20)\d{2}/);
    if (ym) return ym[0];
  }
  return "";
}

async function fetchTmdbMetadata(tmdbId, mediaType, env, seasonNum) {
  const base = getTmdbBase(env);
  const keys = getTmdbKeys(env);
  if (!keys.length) return null;
  const endpoint = mediaType === "series" ? "tv" : "movie";

  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    const d = await fetchJson(
      base +
        "/" +
        endpoint +
        "/" +
        tmdbId +
        "?api_key=" +
        encodeURIComponent(key) +
        "&language=vi-VN"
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
    return { title: title, origTitle: origTitle, year: year, mediaType: mediaType };
  }
  return null;
}

async function fetchImdbToTmdb(imdbId, mediaType, env, seasonNum) {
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
        ? (d.tv_results && d.tv_results.length ? d.tv_results : d.movie_results)
        : (d.movie_results && d.movie_results.length ? d.movie_results : d.tv_results);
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
      return { title: title, origTitle: origTitle, year: year, mediaType: mediaType };
    }
  }

  // Fallback to Cinemeta (no TMDB key needed)
  try {
    const cmType = mediaType === "series" ? "series" : "movie";
    const d = await fetchJson(
      CINEMETA_BASE + "/meta/" + cmType + "/" + encodeURIComponent(imdbId) + ".json"
    );
    const m = d && d.meta;
    if (m && m.name) {
      let year = "";
      const ym = String(m.releaseInfo || m.year || "").match(/(19|20)\d{2}/);
      if (ym) year = ym[0];
      if (mediaType === "series" && seasonNum > 0 && Array.isArray(m.videos)) {
        let found = "";
        for (let v = 0; v < m.videos.length; v++) {
          const vid = m.videos[v] || {};
          if (
            Number(vid.season) === Number(seasonNum) &&
            (Number(vid.episode) === 1 || Number(vid.number) === 1)
          ) {
            const rm = String(vid.released || vid.firstAired || "").match(/(19|20)\d{2}/);
            if (rm) { found = rm[0]; break; }
          }
        }
        if (!found) {
          for (let v2 = 0; v2 < m.videos.length; v2++) {
            const vid2 = m.videos[v2] || {};
            if (Number(vid2.season) === Number(seasonNum)) {
              const rm2 = String(vid2.released || vid2.firstAired || "").match(/(19|20)\d{2}/);
              if (rm2) { found = rm2[0]; break; }
            }
          }
        }
        if (found) year = found;
      }
      return {
        title: m.name,
        origTitle: m.originalName || m.name,
        year: year,
        mediaType: mediaType,
      };
    }
  } catch (_) {}
  return null;
}

async function searchSiteCandidates(query) {
  const slugQ = slugifyQuery(query);
  if (!slugQ) return [];
  const r = await fetchText("/search/" + slugQ + "/", BASE_URL + "/");
  if (!r.ok || !r.text) return [];
  return parseCards(r.text, "movie");
}

function addQueryUnique(list, seen, q) {
  const s = String(q || "").trim();
  if (!s) return;
  const key = foldVietnamese(s);
  if (!key || seen[key]) return;
  seen[key] = true;
  list.push(s);
}

function buildQueryVariants(metaQuery, seasonNum) {
  const out = [];
  const seen = {};
  const title = metaQuery.title || "";
  const orig = metaQuery.origTitle || "";
  if (metaQuery.mediaType === "series" && seasonNum > 0) {
    if (title) addQueryUnique(out, seen, title + " Mùa " + seasonNum);
    if (orig) addQueryUnique(out, seen, orig + " Season " + seasonNum);
    if (title) addQueryUnique(out, seen, title);
    if (orig) addQueryUnique(out, seen, orig);
  } else {
    if (title) addQueryUnique(out, seen, title);
    if (orig) addQueryUnique(out, seen, orig);
  }
  return out;
}

function buildMatchNorms(metaQuery, seasonNum) {
  const out = [];
  const seen = {};
  function addVariant(s) {
    const n = normalizeMatchText(s);
    if (!n || seen[n]) return;
    seen[n] = true;
    out.push(n);
  }
  const title = metaQuery.title || "";
  const orig = metaQuery.origTitle || "";
  addVariant(title);
  addVariant(orig);
  if (metaQuery.mediaType === "series" && seasonNum > 0) {
    if (title) addVariant(title + " Mua " + seasonNum);
    if (orig) addVariant(orig + " Season " + seasonNum);
  }
  return out;
}

function hasExactCandidate(cards, metaQuery, seasonNum) {
  const qNorms = buildMatchNorms(metaQuery, seasonNum);
  if (!qNorms.length) return false;
  for (let i = 0; i < cards.length; i++) {
    const c = cards[i];
    const marker = seasonMarkerOf(c.title + " " + c.altTitle + " " + c.slug);
    if (metaQuery.mediaType === "series" && seasonNum > 0) {
      if (seasonNum > 1 && marker !== seasonNum) continue;
      if (seasonNum === 1 && marker > 0 && marker !== 1) continue;
    }
    const candNorms = [normalizeMatchText(c.title), normalizeMatchText(c.altTitle)];
    for (let a = 0; a < candNorms.length; a++) {
      if (!candNorms[a]) continue;
      for (let b = 0; b < qNorms.length; b++) {
        if (candNorms[a] === qNorms[b]) return true;
      }
    }
  }
  return false;
}

function scoreCandidate(cand, metaQuery, seasonNum) {
  const candNorms = [
    normalizeMatchText(cand.title),
    normalizeMatchText(cand.altTitle),
    normalizeMatchText(String(cand.slug || "").replace(/-/g, " ")),
  ].filter(Boolean);
  const qNorms = buildMatchNorms(metaQuery, seasonNum);
  if (!candNorms.length || !qNorms.length) return 0;

  let best = 0;
  for (let i = 0; i < qNorms.length; i++) {
    const qn = qNorms[i];
    for (let j = 0; j < candNorms.length; j++) {
      const cn = candNorms[j];
      let s = 0;
      if (cn === qn) {
        s = 100;
      } else if (cn.indexOf(qn) !== -1 || qn.indexOf(cn) !== -1) {
        s = 80;
      } else {
        const qTokens = qn.split(" ").filter(function (t) { return t.length >= 2; });
        if (qTokens.length > 0) {
          let matched = 0;
          for (let k = 0; k < qTokens.length; k++) {
            if (cn.indexOf(qTokens[k]) !== -1) matched++;
          }
          const ratio = matched / qTokens.length;
          if (ratio >= 0.6) s = Math.round(ratio * 75);
        }
      }
      if (s > best) best = s;
    }
  }
  if (best < 50) return 0;

  let score = best;

  const marker = seasonMarkerOf(cand.title + " " + cand.altTitle + " " + cand.slug);
  const candIsSeries = cand.type === "series" || marker > 0;
  if ((metaQuery.mediaType === "series") === candIsSeries) score += 12;
  else score -= 15;

  if (metaQuery.mediaType === "series" && seasonNum > 0) {
    if (marker === seasonNum) score += 25;
    else if (marker > 0) score -= 70;
    else if (seasonNum === 1) score += 5;
    else score -= 25;
  }

  if (metaQuery.year && cand.year) {
    const diff = Math.abs(parseInt(metaQuery.year, 10) - parseInt(cand.year, 10));
    if (diff === 0) score += 12;
    else if (diff <= 1) score += 6;
    else if (diff > 2) score -= 45;
  }
  return score;
}

function detailTitleMatches(detail, metaQuery, seasonNum) {
  const qNorms = buildMatchNorms(metaQuery, seasonNum);
  const dNorms = [
    normalizeMatchText(detail.title),
    normalizeMatchText(detail.altTitle),
    normalizeMatchText(String(detail.slug || "").replace(/-/g, " ")),
  ].filter(Boolean);
  for (let i = 0; i < qNorms.length; i++) {
    const qn = qNorms[i];
    for (let j = 0; j < dNorms.length; j++) {
      const dn = dNorms[j];
      if (dn === qn) return true;
      if (qn.length >= 3 && dn.indexOf(qn) !== -1) return true;
      if (dn.length >= 3 && qn.indexOf(dn) !== -1) return true;
      const qTokens = qn.split(" ").filter(function (t) { return t.length >= 2; });
      if (qTokens.length > 0) {
        let matched = 0;
        for (let k = 0; k < qTokens.length; k++) {
          if (dn.indexOf(qTokens[k]) !== -1) matched++;
        }
        if (matched / qTokens.length >= 0.75) return true;
      }
    }
  }
  return false;
}

function verifyDetailCandidate(detail, metaQuery, seasonNum) {
  if (!detail) return false;

  // Type gate
  if (metaQuery.mediaType === "series") {
    if (!detail.isSeries) return false;
  } else if (detail.isSeries) {
    return false;
  }

  // Season gate for series
  if (metaQuery.mediaType === "series" && seasonNum > 0) {
    const marker = seasonMarkerOf(detail.title + " " + detail.altTitle + " " + detail.slug);
    if (seasonNum > 1) {
      if (marker !== seasonNum) return false;
    } else if (marker > 0 && marker !== 1) {
      return false;
    }
  }

  // Title gate
  if (!detailTitleMatches(detail, metaQuery, seasonNum)) return false;

  // Year gate (±2 years)
  if (metaQuery.year && detail.year) {
    const yq = parseInt(metaQuery.year, 10);
    const yd = parseInt(detail.year, 10);
    if (!isNaN(yq) && !isNaN(yd) && Math.abs(yq - yd) > 2) return false;
  }
  return true;
}

async function resolveExternalToSlug(metaQuery, seasonNum) {
  const queries = buildQueryVariants(metaQuery, seasonNum);
  const cards = [];
  const seen = {};
  for (let i = 0; i < queries.length; i++) {
    const list = await searchSiteCandidates(queries[i]);
    for (let j = 0; j < list.length; j++) {
      const c = list[j];
      if (!c.slug || seen[c.slug]) continue;
      seen[c.slug] = true;
      cards.push(c);
    }
    if (hasExactCandidate(cards, metaQuery, seasonNum)) break;
  }
  if (!cards.length) return null;

  const ranked = [];
  for (let k = 0; k < cards.length; k++) {
    const sc = scoreCandidate(cards[k], metaQuery, seasonNum);
    if (sc > 0) ranked.push({ card: cards[k], score: sc });
  }
  ranked.sort(function (a, b) { return b.score - a.score; });
  if (!ranked.length || ranked[0].score < 50) return null;

  const maxTry = Math.min(ranked.length, 4);
  for (let r = 0; r < maxTry; r++) {
    if (ranked[r].score < 50) break;
    const slug = ranked[r].card.slug;
    const dRes = await fetchText("/phim/" + encodeURIComponent(slug), BASE_URL + "/");
    if (!dRes.ok || !dRes.text) continue;
    const detail = parseDetailPage(dRes.text, slug);
    if (verifyDetailCandidate(detail, metaQuery, seasonNum)) {
      return { slug: slug, detail: detail };
    }
  }
  return null;
}

// ============================================================
// Stremio Addon Handlers: Catalog, Meta, Stream
// ============================================================

function searchPageFromSkip(skip) {
  if (skip <= 0) return 1;
  return Math.floor((skip - SEARCH_PAGE1_SIZE) / SEARCH_NEXT_SIZE) + 2;
}

async function handleCatalog({ type, id, catalogId, extra }) {
  try {
    BASE_URL = await resolveBaseUrl();
    const catId = catalogId || id || "baprang_movies";
    const cfg = CATALOG_CONFIG[catId] || CATALOG_CONFIG.baprang_movies;
    const defaultType = type === "series" ? "series" : cfg.defaultType || (type === "series" ? "series" : "movie");
    const search = extra && extra.search ? String(extra.search).trim() : "";
    const skip = Math.max(0, parseInt((extra && extra.skip) || "0", 10) || 0);

    if (search) {
      const slugQ = slugifyQuery(search);
      if (!slugQ) return { metas: [] };
      const page = searchPageFromSkip(skip);
      const path =
        page > 1
          ? "/search/" + slugQ + "/" + page
          : "/search/" + slugQ + "/";
      const r = await fetchText(path, BASE_URL + "/");
      if (!r.ok || !r.text) return { metas: [] };
      const cards = parseCards(r.text, defaultType);
      return { metas: cards.map(cardToMeta) };
    }

    let page = 1;
    let path = "";
    if (cfg.kind === "genre") {
      page = Math.floor(skip / PAGE_SIZE_GENRE) + 1;
      path = page > 1 ? "/the-loai/" + cfg.slug + "/" + page : "/the-loai/" + cfg.slug + "/";
    } else {
      page = Math.floor(skip / cfg.pageSize) + 1;
      path = page > 1 ? cfg.path + "page-" + page + "/" : cfg.path;
    }

    const r = await fetchText(path, BASE_URL + "/");
    if (!r.ok || !r.text) return { metas: [] };
    const cards = parseCards(r.text, cfg.defaultType || defaultType);
    return { metas: cards.map(cardToMeta) };
  } catch (_) {
    return { metas: [] };
  }
}

async function handleMeta({ type, id }) {
  try {
    BASE_URL = await resolveBaseUrl();
    const rawId = String(id || "");
    const parts = rawId.split(":");
    const prefix = (parts[0] || "").toLowerCase();
    const slug = (prefix === "baprang" ? parts[1] : parts[0] || "").trim();
    if (!slug) return { meta: null };

    const dRes = await fetchText("/phim/" + encodeURIComponent(slug), BASE_URL + "/");
    if (!dRes.ok || !dRes.text) return { meta: null };

    const detail = parseDetailPage(dRes.text, slug);
    const metaType = detail.isSeries ? "series" : "movie";
    const meta = {
      id: "baprang:" + slug,
      type: metaType,
      name: detail.title || slug,
      posterShape: "poster",
    };
    if (detail.poster) {
      meta.poster = detail.poster;
      meta.background = detail.poster;
    }
    if (detail.description) meta.description = detail.description;
    if (detail.year) meta.releaseInfo = detail.year;
    if (detail.rating) meta.imdbRating = detail.rating;
    if (detail.genres && detail.genres.length) meta.genres = detail.genres;
    if (detail.country) meta.country = detail.country;
    meta.status = mapStremioStatus(
      detail.statusRaw,
      detail.isSeries,
      detail.episodes.length,
      detail.numberOfEpisodes
    );

    if (detail.isSeries) {
      const videos = [];
      for (let i = 0; i < detail.episodes.length; i++) {
        const ep = detail.episodes[i];
        videos.push({
          id: "baprang:" + slug + ":1:" + ep,
          title: "Tập " + ep,
          season: 1,
          episode: ep,
        });
      }
      meta.videos = videos;
    }
    return { meta: meta };
  } catch (_) {
    return { meta: null };
  }
}

async function handleStream({ type, id, env }) {
  try {
    BASE_URL = await resolveBaseUrl();
    const rawId = String(id || "").trim();
    if (!rawId) return { streams: [] };
    const parts = rawId.split(":");
    const prefix = (parts[0] || "").toLowerCase();
    const stremioType = type === "series" || type === "tv" ? "series" : "movie";
    let isSeriesReq = stremioType === "series";
    let slug = "";
    let seasonNum = 1;
    let episodeNum = 1;
    let preloadedDetail = null;

    if (prefix === "baprang") {
      slug = String(parts[1] || "").trim();
      if (!slug) return { streams: [] };
      if (parts.length >= 4) {
        seasonNum = parseInt(parts[2] || "1", 10) || 1;
        episodeNum = parseInt(parts[3] || "1", 10) || 1;
        isSeriesReq = true;
      }
    } else if (prefix === "tmdb") {
      const tmdbId = parseInt(parts[1] || "", 10);
      if (!tmdbId) return { streams: [] };
      if (isSeriesReq) {
        seasonNum = parseInt(parts[2] || "1", 10) || 1;
        episodeNum = parseInt(parts[3] || "1", 10) || 1;
      }
      const tmdbMeta = await fetchTmdbMetadata(tmdbId, stremioType, env, seasonNum);
      if (!tmdbMeta) return { streams: [] };
      const mapped = await resolveExternalToSlug(tmdbMeta, seasonNum);
      if (!mapped) return { streams: [] };
      slug = mapped.slug;
      preloadedDetail = mapped.detail;
    } else if (prefix === "imdb" || /^tt\d+$/i.test(prefix)) {
      const isImdbPrefix = prefix === "imdb";
      const imdbId = isImdbPrefix ? parts[1] || "" : parts[0];
      if (!imdbId) return { streams: [] };
      if (isSeriesReq) {
        seasonNum = parseInt((isImdbPrefix ? parts[2] : parts[1]) || "1", 10) || 1;
        episodeNum = parseInt((isImdbPrefix ? parts[3] : parts[2]) || "1", 10) || 1;
      }
      const imdbMeta = await fetchImdbToTmdb(imdbId, stremioType, env, seasonNum);
      if (!imdbMeta) return { streams: [] };
      const mapped2 = await resolveExternalToSlug(imdbMeta, seasonNum);
      if (!mapped2) return { streams: [] };
      slug = mapped2.slug;
      preloadedDetail = mapped2.detail;
    } else {
      return { streams: [] };
    }

    if (!slug) return { streams: [] };

    let detail = preloadedDetail;
    if (!detail) {
      const dRes = await fetchText("/phim/" + encodeURIComponent(slug), BASE_URL + "/");
      if (!dRes.ok || !dRes.text) return { streams: [] };
      detail = parseDetailPage(dRes.text, slug);
    }

    const useSeries = isSeriesReq || detail.isSeries;
    let watchPath = "";
    if (useSeries) {
      watchPath = "/phim/" + encodeURIComponent(slug) + "/tap-" + episodeNum;
    } else if (detail.movieWatchPath) {
      watchPath = detail.movieWatchPath;
    } else {
      watchPath = "/phim/" + encodeURIComponent(slug) + "/tap-full";
    }

    const metaInfo = {
      slug: slug,
      displayTitle: detail.title + (useSeries ? " • Tập " + episodeNum : ""),
      audioFallback: detail.statusRaw || "",
    };

    const streams = await resolveStreamsFromWatch(watchPath, detail, metaInfo);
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
