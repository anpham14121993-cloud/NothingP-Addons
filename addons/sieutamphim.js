/**
 * Nothing-P • Siêu Tầm Phim — Online Local Stremio Addon for Aio-Stream
 *
 * Runs directly on the user's device inside QuickJS + OkHttp + LocalProxyHttpServer:
 *  - Auto-discovers active anti-block proxy domains & secret from sieutamphim.pro
 *  - Completes official SHA-256 portal handshake (stp_token / stp_portal_auth cookie)
 *  - Resolves HX (AbyssCDN) to direct byte-range-seekable MP4 streams (1080p/720p/360p)
 *    using pure-JS MD5 + AES-256-CTR (zero external deps, QuickJS ES2020 compliant)
 *  - Resolves LV (LoadVid) HLS streams + direct .m3u8/.mp4 embeds
 *  - Supports native stp:<slug> IDs and cross-addon tmdb: / imdb: / tt IDs
 */

const PORTAL_URL = "https://www.sieutamphim.pro/";
const FALLBACK_MAIN_URL = "https://www.sieutamphim.cloud";
const FALLBACK_PROXY_URLS = [
  "https://server.sieutamphim.art",
  "https://play.sieutamphim.top",
  "https://bin.sieutamphim.fun",
  "https://get.sieutamphim.site",
];
const FALLBACK_PROXY_SECRET = "sieutamphim_secret_proxy_key_2026";
const FALLBACK_IMG_BASE = "https://server.sieutamphim.art";
const DEFAULT_TMDB_BASE = "https://api.themoviedb.org/3";
const DEFAULT_TMDB_KEY = "b97222227e0440713868b5d5b71898b0";
const PAGE_SIZE = 42;

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const CATALOG_PATHS = {
  stp_movies: "/tu-khoa/movie/",
  stp_series: "/tu-khoa/series/",
  stp_vietdub: "/tu-khoa/vietdub/",
  stp_voiceover: "/tu-khoa/voice-over/",
  stp_latest: "/tat-ca-phim/",
};

const SEARCH_EXTRA = [
  { name: "search", isRequired: false },
  { name: "skip", isRequired: false },
];

const manifest = {
  id: "community.sieutamphim.local",
  version: "1.0.12",
  name: "Nothing-P • Siêu Tầm Phim",
  description:
    "Kho phim Lồng Tiếng & Thuyết Minh HD/Full HD từ Siêu Tầm Phim (tự động định tuyến cổng chính thức, hỗ trợ đa server NC/FS/HX/LV/KP/VS/VH/OK/VK/GJ/BG/GR/YT)",
  idPrefixes: ["stp", "tmdb", "imdb", "tt"],
  resources: [
    "catalog",
    { name: "meta", types: ["movie", "series"], idPrefixes: ["stp"] },
    {
      name: "stream",
      types: ["movie", "series"],
      idPrefixes: ["stp", "tmdb", "imdb", "tt"],
    },
  ],
  types: ["movie", "series"],
  catalogs: [
    {
      type: "movie",
      id: "stp_movies",
      name: "Siêu Tầm Phim • Phim Lẻ",
      extra: SEARCH_EXTRA,
    },
    {
      type: "series",
      id: "stp_series",
      name: "Siêu Tầm Phim • Phim Bộ",
      extra: SEARCH_EXTRA,
    },
    {
      type: "series",
      id: "stp_vietdub",
      name: "Siêu Tầm Phim • Lồng Tiếng",
      extra: SEARCH_EXTRA,
    },
    {
      type: "series",
      id: "stp_voiceover",
      name: "Siêu Tầm Phim • Thuyết Minh",
      extra: SEARCH_EXTRA,
    },
    {
      type: "movie",
      id: "stp_latest",
      name: "Siêu Tầm Phim • Mới Cập Nhật",
      extra: SEARCH_EXTRA,
    },
  ],
};

// ============================================================
// Pure-JS UTF-8, HTML, Text & Cookie Utilities (ES2020 / QuickJS)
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
    .replace(/\b(htv3|tvh|ace|media|iqiyi|netflix|fpt|play|tvb|sao|vtv|remux|ban quyen|vietdub|long tieng|thuyet minh|vietsub|phu de|voice-over|dubbing|full|hd|1080p|720p|4k)\b/gi, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function decodeHtml(str) {
  return String(str || "")
    .replace(/&amp;/g, "&")
    .replace(/&#0?39;/g, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&quot;/g, '"')
    .replace(/&#34;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&ndash;/g, "-")
    .replace(/&mdash;/g, "-")
    .replace(/&hellip;/g, "...")
    .replace(/&#(\d+);/g, function (_, n) {
      return String.fromCharCode(parseInt(n, 10));
    })
    .trim();
}

function stripTags(html) {
  return decodeHtml(String(html || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " "));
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
    if (code < 0x80) {
      out.push(code);
    } else if (code < 0x800) {
      out.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code < 0x10000) {
      out.push(
        0xe0 | (code >> 12),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f)
      );
    } else {
      out.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f)
      );
    }
  }
  return new Uint8Array(out);
}

function bytesToUtf8(bytes) {
  let out = "";
  let i = 0;
  const len = bytes.length;
  while (i < len) {
    const b0 = bytes[i++];
    if (b0 < 0x80) {
      out += String.fromCharCode(b0);
    } else if ((b0 & 0xe0) === 0xc0 && i < len) {
      const b1 = bytes[i++];
      out += String.fromCharCode(((b0 & 0x1f) << 6) | (b1 & 0x3f));
    } else if ((b0 & 0xf0) === 0xe0 && i + 1 < len) {
      const b1 = bytes[i++];
      const b2 = bytes[i++];
      out += String.fromCharCode(
        ((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f)
      );
    } else if ((b0 & 0xf8) === 0xf0 && i + 2 < len) {
      const b1 = bytes[i++];
      const b2 = bytes[i++];
      const b3 = bytes[i++];
      let cp =
        ((b0 & 0x07) << 18) |
        ((b1 & 0x3f) << 12) |
        ((b2 & 0x3f) << 6) |
        (b3 & 0x3f);
      cp -= 0x10000;
      out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
    } else {
      out += "\ufffd";
    }
  }
  return out;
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

function rot13(str) {
  return String(str || "").replace(/[a-zA-Z]/g, function (c) {
    const code = c.charCodeAt(0);
    const limit = c <= "Z" ? 90 : 122;
    const next = code + 13;
    return String.fromCharCode(next <= limit ? next : next - 26);
  });
}

function safeAtob(b64) {
  try {
    let s = String(b64 || "").replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/");
    while (s.length % 4 !== 0) s += "=";
    return atob(s);
  } catch (_) {
    return "";
  }
}

function safeBtoa(str) {
  try {
    return btoa(String(str || ""));
  } catch (_) {
    return "";
  }
}

function extractCookieByName(setCookieHeader, name) {
  if (!setCookieHeader || !name) return "";
  const re = new RegExp("(?:^|,\\s*)" + name + "=([^;,\\s]+)");
  const m = String(setCookieHeader).match(re);
  return m ? m[1] : "";
}

function extractCookiesForLoadVid(setCookieHeader) {
  const names = ["XSRF-TOKEN", "prisave_session", "loadvid_session"];
  const pairs = [];
  for (let i = 0; i < names.length; i++) {
    const val = extractCookieByName(setCookieHeader, names[i]);
    if (val) pairs.push(names[i] + "=" + val);
  }
  return pairs.join("; ");
}

function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n <= 0) return "";
  if (n >= 1024 * 1024 * 1024) {
    return (n / (1024 * 1024 * 1024)).toFixed(2) + " GB";
  }
  return Math.round(n / (1024 * 1024)) + " MB";
}

// ============================================================
// Pure-JS Crypto: SHA-256, MD5 (incl. Abyss Number quirk), AES-256-CTR
// ============================================================

function sha256Hex(asciiStr) {
  const bytes = utf8ToBytes(asciiStr);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const hiBits = Math.floor(bitLen / 0x100000000);
  const loBits = bitLen >>> 0;
  padded[paddedLen - 8] = (hiBits >>> 24) & 0xff;
  padded[paddedLen - 7] = (hiBits >>> 16) & 0xff;
  padded[paddedLen - 6] = (hiBits >>> 8) & 0xff;
  padded[paddedLen - 5] = hiBits & 0xff;
  padded[paddedLen - 4] = (loBits >>> 24) & 0xff;
  padded[paddedLen - 3] = (loBits >>> 16) & 0xff;
  padded[paddedLen - 2] = (loBits >>> 8) & 0xff;
  padded[paddedLen - 1] = loBits & 0xff;

  const K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];

  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  const w = new Int32Array(64);
  const rotr = (v, n) => (v >>> n) | (v << (32 - n));

  for (let off = 0; off < paddedLen; off += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] =
        (padded[off + i * 4] << 24) |
        (padded[off + i * 4 + 1] << 16) |
        (padded[off + i * 4 + 2] << 8) |
        padded[off + i * 4 + 3];
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + K[i] + w[i]) | 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0;
      d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    h0 = (h0 + a) | 0; h1 = (h1 + b) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0;
    h4 = (h4 + e) | 0; h5 = (h5 + f) | 0; h6 = (h6 + g) | 0; h7 = (h7 + h) | 0;
  }

  const hs = [h0, h1, h2, h3, h4, h5, h6, h7];
  let hex = "";
  for (let i = 0; i < 8; i++) {
    hex += (hs[i] >>> 0).toString(16).padStart(8, "0");
  }
  return hex;
}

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

// Replicates npm `md5` quirk when passed a Number (digits treated as 0..9 bytes, not ASCII 48..57)
function md5AbyssHex(input) {
  if (typeof input === "number") {
    const s = String(input);
    const bytes = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) {
      bytes[i] = Number(s.charAt(i)) & 0xff;
    }
    return md5BytesHex(bytes);
  }
  return md5BytesHex(utf8ToBytes(String(input || "")));
}

// Pure-JS AES-256-CTR (14 rounds, 128-bit big-endian counter)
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

function aes256ExpandKey(keyBytes) {
  const rk = new Uint8Array(240);
  rk.set(keyBytes.subarray(0, 32));
  let bytesGenerated = 32;
  let rconIter = 1;
  const temp = new Uint8Array(4);
  while (bytesGenerated < 240) {
    for (let i = 0; i < 4; i++) temp[i] = rk[bytesGenerated - 4 + i];
    if (bytesGenerated % 32 === 0) {
      const t = temp[0];
      temp[0] = AES_SBOX[temp[1]] ^ AES_RCON[rconIter++];
      temp[1] = AES_SBOX[temp[2]];
      temp[2] = AES_SBOX[temp[3]];
      temp[3] = AES_SBOX[t];
    } else if (bytesGenerated % 32 === 16) {
      for (let i = 0; i < 4; i++) temp[i] = AES_SBOX[temp[i]];
    }
    for (let i = 0; i < 4; i++) {
      rk[bytesGenerated] = rk[bytesGenerated - 32] ^ temp[i];
      bytesGenerated++;
    }
  }
  return rk;
}

function aes256EncryptBlock(input16, rk) {
  const s = new Uint8Array(16);
  for (let i = 0; i < 16; i++) s[i] = input16[i] ^ rk[i];
  const xtime = (x) => ((x << 1) ^ (x & 0x80 ? 0x1b : 0)) & 0xff;

  for (let round = 1; round <= 14; round++) {
    // SubBytes
    for (let i = 0; i < 16; i++) s[i] = AES_SBOX[s[i]];
    // ShiftRows (column-major state)
    let t = s[1]; s[1] = s[5]; s[5] = s[9]; s[9] = s[13]; s[13] = t;
    t = s[2]; s[2] = s[10]; s[10] = t;
    t = s[6]; s[6] = s[14]; s[14] = t;
    t = s[15]; s[15] = s[11]; s[11] = s[7]; s[7] = s[3]; s[3] = t;
    // MixColumns (all rounds except 14)
    if (round < 14) {
      for (let c = 0; c < 4; c++) {
        const i = c * 4;
        const a0 = s[i], a1 = s[i + 1], a2 = s[i + 2], a3 = s[i + 3];
        const xr = a0 ^ a1 ^ a2 ^ a3;
        s[i]     ^= xr ^ xtime(a0 ^ a1);
        s[i + 1] ^= xr ^ xtime(a1 ^ a2);
        s[i + 2] ^= xr ^ xtime(a2 ^ a3);
        s[i + 3] ^= xr ^ xtime(a3 ^ a0);
      }
    }
    // AddRoundKey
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
    // Increment 128-bit big-endian counter
    for (let i = 15; i >= 0; i--) {
      counter[i] = (counter[i] + 1) & 0xff;
      if (counter[i] !== 0) break;
    }
  }
  return out;
}

function abyssDecryptMedia(latin1Cipher, passStr) {
  const keyBytes = utf8ToBytes(md5AbyssHex(passStr));
  const plainBytes = aes256CtrXor(
    latin1ToBytes(latin1Cipher),
    keyBytes,
    keyBytes.subarray(0, 16)
  );
  return bytesToUtf8(plainBytes);
}

function abyssEncryptSoraPath(pathStr, sizeNum) {
  const keyBytes = utf8ToBytes(md5AbyssHex(Number(sizeNum)));
  const ct = aes256CtrXor(
    utf8ToBytes(pathStr),
    keyBytes,
    keyBytes.subarray(0, 16)
  );
  const b1 = safeBtoa(bytesToLatin1(ct)).replace(/=/g, "");
  return safeBtoa(b1).replace(/=/g, "");
}

// ============================================================
// Portal Discovery & Official Proxy Session Bootstrap
// ============================================================

async function fetchPortalConfig() {
  try {
    const res = await fetch(PORTAL_URL, {
      headers: {
        "User-Agent": USER_AGENT,
        Accept: "text/html,application/xhtml+xml,*/*;q=0.8",
      },
    });
    if (!res.ok) throw new Error("portal " + res.status);
    const html = await res.text();
    const mainMatch = html.match(/MAIN_URL\s*=\s*"([^"]+)"/);
    const proxiesMatch = html.match(/ACTIVE_PROXY_URLS\s*=\s*(\[[^\]]+\])/);
    const secretMatch = html.match(/PROXY_SECRET\s*=\s*"([^"]+)"/);
    const tsMatch = html.match(/SERVER_TIMESTAMP\s*=\s*(\d+)/);

    let mainUrl = FALLBACK_MAIN_URL;
    if (mainMatch && mainMatch[1]) {
      mainUrl = mainMatch[1].replace(/\\\//g, "/").replace(/\/+$/, "");
    }
    let proxies = FALLBACK_PROXY_URLS.slice();
    if (proxiesMatch && proxiesMatch[1]) {
      try {
        const parsed = JSON.parse(proxiesMatch[1]);
        if (Array.isArray(parsed) && parsed.length > 0) {
          proxies = parsed.map((u) => String(u).replace(/\/+$/, ""));
        }
      } catch (_) {}
    }
    const secret =
      secretMatch && secretMatch[1] ? secretMatch[1] : FALLBACK_PROXY_SECRET;
    const serverTime = tsMatch ? parseInt(tsMatch[1], 10) : Date.now();
    return { mainUrl, proxies, secret, serverTime };
  } catch (_) {
    return {
      mainUrl: FALLBACK_MAIN_URL,
      proxies: FALLBACK_PROXY_URLS.slice(),
      secret: FALLBACK_PROXY_SECRET,
      serverTime: Date.now(),
    };
  }
}

async function bootstrapSession() {
  const cfg = await fetchPortalConfig();
  const tokenTime = cfg.serverTime || Date.now();
  const token = sha256Hex(tokenTime + ":" + cfg.secret);

  // Try official anti-block proxy pool first (reliable on VN ISPs), then mainUrl
  for (let i = 0; i < cfg.proxies.length; i++) {
    const baseUrl = cfg.proxies[i];
    try {
      const authUrl =
        baseUrl +
        "/?stp_token=" +
        encodeURIComponent(token) +
        "&stp_time=" +
        tokenTime;
      const res = await fetch(authUrl, {
        headers: {
          "User-Agent": USER_AGENT,
          Accept: "text/html,application/xhtml+xml,*/*;q=0.8",
          Referer: PORTAL_URL,
        },
        redirect: "manual",
      });
      const setCookie = res.headers.get("set-cookie") || "";
      const authVal = extractCookieByName(setCookie, "stp_portal_auth");
      if (authVal) {
        return { baseUrl, cookie: "stp_portal_auth=" + authVal };
      }
      if (res.status >= 200 && res.status < 300) {
        return { baseUrl, cookie: "" };
      }
    } catch (_) {}
  }

  // Fallback directly to MAIN_URL (works if user has Secure DNS / non-VN ISP)
  return { baseUrl: cfg.mainUrl, cookie: "" };
}

function safeAsciiUrl(rawUrl) {
  const s = String(rawUrl || "").trim();
  if (!s) return "";
  try {
    return encodeURI(decodeURI(s));
  } catch (_) {
    return s.replace(/[^\x20-\x7e]/g, (ch) => encodeURIComponent(ch));
  }
}

async function fetchSiteText(session, pathOrUrl, referer) {
  const rawUrl = /^https?:\/\//i.test(pathOrUrl)
    ? pathOrUrl
    : session.baseUrl + (pathOrUrl.startsWith("/") ? pathOrUrl : "/" + pathOrUrl);
  const url = safeAsciiUrl(rawUrl);
  const headers = {
    "User-Agent": USER_AGENT,
    Accept: "text/html,application/xhtml+xml,application/json,*/*;q=0.8",
    "Accept-Language": "vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7",
  };
  if (session.cookie) headers.Cookie = session.cookie;
  if (referer) headers.Referer = safeAsciiUrl(referer);
  const res = await fetch(url, { headers });
  if (!res.ok) return { ok: false, status: res.status, text: "" };
  return { ok: true, status: res.status, text: await res.text() };
}

// ============================================================
// HTML Parsers: Catalog, Search, Detail, Watch / Episodes
// ============================================================

function resolvePosterUrl(rawUrl, baseUrl) {
  const s = String(rawUrl || "").trim();
  if (!s) return "";
  const activeBase = (baseUrl || FALLBACK_IMG_BASE).replace(/\/+$/, "");
  if (/^https?:\/\//i.test(s)) {
    return s.replace(
      /^https?:\/\/(?:[a-z0-9-]+\.)?sieutamphim\.[a-z]{2,}\b/i,
      activeBase
    );
  }
  if (s.startsWith("//")) return "https:" + s;
  return activeBase + (s.startsWith("/") ? s : "/" + s);
}

function extractSlugFromHref(href) {
  const m = String(href || "").match(/\/xem-phim\/([^/?#]+)\/?/i);
  return m ? decodeURIComponent(m[1]).replace(/\/+$/, "") : "";
}

function guessItemType(badge, slug, defaultType) {
  const b = foldVietnamese(badge || "");
  if (/\b\d+\s*\/\s*\d+\b|\btap\s*\d+/i.test(b)) return "series";
  if (/\bmovie\b|\bphim le\b/i.test(b)) return "movie";
  if (/\bphan\s*\d+|\bseason\s*\d+/i.test(foldVietnamese(slug || ""))) return "series";
  if (/\bhd\b|\bfull\b/i.test(b) && !/\//.test(b)) return "movie";
  return defaultType || "movie";
}

function parseCatalogCards(html, baseUrl, defaultType) {
  const metas = [];
  const seen = {};
  const listStart = html.indexOf('<div class="list-movies">');
  const slice = listStart >= 0 ? html.slice(listStart) : html;
  const cardRe =
    /<div class="item">\s*<a href="([^"]*\/xem-phim\/[^"]+)"[^>]*>([\s\S]*?)<\/a>\s*<\/div>/gi;
  let m;
  while ((m = cardRe.exec(slice)) !== null) {
    const href = m[1];
    const body = m[2];
    const slug = extractSlugFromHref(href);
    if (!slug || seen[slug]) continue;
    seen[slug] = true;

    const titleMatch = body.match(/<h2[^>]*>([\s\S]*?)<\/h2>/i);
    const altMatch = body.match(/alt="([^"]+)"/i);
    const imgMatch =
      body.match(/data-src="([^"]+)"/i) || body.match(/src="([^"]+)"/i);
    const badgeMatch = body.match(/<div class="tag-content">([\s\S]*?)<\/div>/i);

    const name = stripTags(
      (titleMatch && titleMatch[1]) || (altMatch && altMatch[1]) || slug
    );
    const badge = badgeMatch ? stripTags(badgeMatch[1]) : "";
    const poster = imgMatch ? resolvePosterUrl(imgMatch[1], baseUrl) : "";
    const type = guessItemType(badge, slug, defaultType);

    metas.push({
      id: "stp:" + slug,
      type,
      name,
      poster,
      posterShape: "poster",
      description: badge || undefined,
    });
  }
  return metas;
}

function parseDetailPage(html, slug, baseUrl) {
  const favMatch = html.match(/id="stp-btn-favorite"([\s\S]*?)>/i);
  const favAttrs = favMatch ? favMatch[1] : "";
  const getAttr = (attrName) => {
    const r = new RegExp(attrName + '="([^"]*)"', "i");
    const hit = favAttrs.match(r);
    return hit ? decodeHtml(hit[1]) : "";
  };

  let title = getAttr("data-title");
  if (!title) {
    const og = html.match(/<meta property="og:title" content="([^"]+)"/i);
    title = og ? decodeHtml(og[1]) : slug.replace(/-/g, " ");
  }

  let poster = resolvePosterUrl(getAttr("data-poster"), baseUrl);
  if (!poster) {
    const ogImg = html.match(/<meta property="og:image" content="([^"]+)"/i);
    poster = ogImg ? resolvePosterUrl(ogImg[1], baseUrl) : "";
  }

  const currentEp = getAttr("data-current-ep");
  let servers = [];
  const rawServers = getAttr("data-servers");
  if (rawServers) {
    try {
      const parsed = JSON.parse(rawServers);
      if (Array.isArray(parsed)) servers = parsed;
    } catch (_) {}
  }

  const watchMatch = html.match(
    /<div class="watch-movie">[\s\S]*?<a href="([^"]+)"/i
  );
  const watchPath = watchMatch
    ? watchMatch[1].replace(/^https?:\/\/[^/]+/i, "")
    : "";

  const ratingMatch = html.match(/class="stp-star-rating"[^>]*data-avg="([^"]+)"/i);
  const imdbRating = ratingMatch ? ratingMatch[1] : "";

  const tags = [];
  const tagSlugs = {};
  const tagRe = /<a href="[^"]*\/tu-khoa\/([^"/]+)\/" class="tag-name">([^<]+)<\/a>/gi;
  let tm;
  while ((tm = tagRe.exec(html)) !== null) {
    tagSlugs[tm[1].toLowerCase()] = true;
    tags.push(decodeHtml(tm[2]));
  }

  const descBlockMatch = html.match(
    /<div class="description-movie">([\s\S]*?)<\/div>/i
  );
  const descHtml = descBlockMatch ? descBlockMatch[1] : "";
  const descLines = descHtml
    .replace(/<\/p>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .split("\n")
    .map((l) => decodeHtml(l).replace(/\s+/g, " ").trim())
    .filter(Boolean);

  let origTitle = "";
  let year = "";
  let broadcaster = "";
  const plotParts = [];
  let inPlot = false;

  for (let i = 0; i < descLines.length; i++) {
    const line = descLines[i];
    if (/^tựa gốc\s*:/i.test(line)) {
      origTitle = line.replace(/^tựa gốc\s*:/i, "").trim();
      const ym = origTitle.match(/\b((?:19|20)\d{2})\b/);
      if (ym) year = ym[1];
    } else if (/^phát sóng trên\s*:/i.test(line)) {
      broadcaster = line.replace(/^phát sóng trên\s*:/i, "").trim();
    } else if (/^nội dung phim\s*:/i.test(line)) {
      inPlot = true;
      const rest = line.replace(/^nội dung phim\s*:/i, "").trim();
      if (rest) plotParts.push(rest);
    } else if (inPlot) {
      plotParts.push(line);
    }
  }

  if (!year) {
    for (let i = 0; i < tags.length; i++) {
      if (/^(?:19|20)\d{2}$/.test(tags[i])) {
        year = tags[i];
        break;
      }
    }
  }

  let audioLabel = "";
  if (tagSlugs["long-tieng"] || tagSlugs["vietdub"] || /lồng tiếng/i.test(title)) {
    audioLabel = "Lồng Tiếng";
  } else if (
    tagSlugs["thuyet-minh"] ||
    tagSlugs["voice-over"] ||
    /thuyết minh/i.test(title)
  ) {
    audioLabel = "Thuyết Minh";
  } else if (tagSlugs["vietsub"] || /vietsub|phụ đề/i.test(title)) {
    audioLabel = "Vietsub";
  }

  const isSeries =
    Boolean(tagSlugs["series"] || tagSlugs["phim-bo"]) ||
    (/^\d+$/.test(currentEp) && parseInt(currentEp, 10) > 1);

  const genres = tags.filter(
    (t) => !/^(?:19|20)\d{2}$/.test(t) && !/phim mới|bản quyền|remux/i.test(t)
  ).slice(0, 8);

  const description =
    plotParts.length > 0
      ? plotParts.join("\n")
      : descLines.slice(0, 6).join("\n");

  return {
    slug,
    title,
    origTitle,
    year,
    broadcaster,
    audioLabel,
    poster,
    imdbRating,
    genres,
    description,
    currentEp,
    servers,
    watchPath,
    isSeries,
  };
}

function parseWatchPage(html) {
  const encMatch = html.match(/var\s+encodedUrl\s*=\s*"([^"]*)"/);
  const embedPhpPath = encMatch && encMatch[1] ? safeAtob(encMatch[1]) : "";

  // Server dropdown items
  const servers = [];
  const srvStart = html.indexOf('id="stp-server-dropdown-menu"');
  if (srvStart >= 0) {
    const srvBlock = html.slice(srvStart, srvStart + 6000);
    const srvRe =
      /<a href="([^"]+)"[^>]*class="server-dropdown-item[^"]*"[^>]*>[\s\S]*?<span class="server-item-name">([^<]+)<\/span>/gi;
    let sm;
    while ((sm = srvRe.exec(srvBlock)) !== null) {
      const path = sm[1].replace(/^https?:\/\/[^/]+/i, "");
      const name = stripTags(sm[2]);
      const codeMatch = path.match(/-([a-z0-9]+)-server\/?$/i);
      servers.push({
        code: codeMatch ? codeMatch[1].toLowerCase() : name.toLowerCase(),
        name,
        path,
      });
    }
  }

  // Episode cards
  const episodes = [];
  const epStart = html.indexOf('id="stp-list-episode"');
  if (epStart >= 0) {
    const epEnd = html.indexOf("<!-- END EPISODE", epStart);
    const epBlock = html.slice(
      epStart,
      epEnd > epStart ? epEnd : epStart + 180000
    );
    const epRe =
      /<a href="([^"]+)"[^>]*class="ep-card-item[^"]*"[^>]*data-ep="([^"]*)"[^>]*title="([^"]*)"/gi;
    let em;
    const seen = {};
    while ((em = epRe.exec(epBlock)) !== null) {
      const rawEp = decodeHtml(em[2]).trim();
      if (!rawEp || seen[rawEp]) continue;
      seen[rawEp] = true;
      episodes.push({
        rawEp,
        title: decodeHtml(em[3]).trim() || "Tập " + rawEp,
        path: em[1].replace(/^https?:\/\/[^/]+/i, ""),
      });
    }
  }

  return { embedPhpPath, servers, episodes };
}

function mapEpisodesToVideos(slug, episodes) {
  const videos = [];
  const seen = {};
  let hasPositive = false;
  for (let i = 0; i < episodes.length; i++) {
    const num = parseInt(episodes[i].rawEp, 10);
    if (!isNaN(num) && num >= 1) {
      hasPositive = true;
      break;
    }
  }

  let specialIdx = 1;
  for (let i = 0; i < episodes.length; i++) {
    const ep = episodes[i];
    const raw = ep.rawEp;
    if (raw === "0" && hasPositive) continue; // tap-0 is typically an empty placeholder
    const numMatch = raw.match(/^(\d+)$/);
    let season = 1;
    let episode = 0;
    if (numMatch) {
      episode = parseInt(numMatch[1], 10);
      if (episode === 0) {
        season = 0;
        episode = specialIdx++;
      }
    } else if (/^full$/i.test(raw)) {
      season = 1;
      episode = 1;
    } else {
      season = 0;
      const digits = raw.match(/(\d+)/);
      episode = digits ? parseInt(digits[1], 10) : specialIdx++;
    }
    const key = season + ":" + episode;
    if (seen[key]) continue;
    seen[key] = true;
    videos.push({
      id: "stp:" + slug + ":" + season + ":" + episode,
      title: ep.title || "Tập " + raw,
      season,
      episode,
    });
  }

  videos.sort((a, b) => a.season - b.season || a.episode - b.episode);
  return videos;
}

// ============================================================
// Stream Resolvers: embed.php -> AbyssCDN (HX) / LoadVid (LV)
// ============================================================

async function resolveEmbedPhp(session, embedPhpPath, watchUrl) {
  if (!embedPhpPath) return "";
  const r = await fetchSiteText(session, embedPhpPath, watchUrl);
  if (!r.ok || !r.text) return "";
  const m =
    r.text.match(/data-payload="([^"]+)"/i) ||
    r.text.match(/name="player-payload"\s+content="([^"]+)"/i);
  if (!m || !m[1]) return "";
  const decoded = decodeHtml(rot13(safeAtob(m[1])));
  return decoded.replace(
    /^https?:\/\/(?:short\.ink|short\.icu|abyssplayer\.com|player\.abyssplayer\.com|play\.abyssplayer\.com)\//i,
    "https://abysscdn.com/"
  );
}

async function resolveAbyssStreams(providerUrl, session, metaInfo) {
  const streams = [];
  try {
    const res = await fetch(providerUrl, {
      headers: {
        "User-Agent": USER_AGENT,
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7",
        Referer: session.baseUrl + "/",
      },
    });
    if (!res.ok) return streams;
    const html = await res.text();
    const dm = html.match(/datas\s*=\s*"([^"]+)"/);
    if (!dm || !dm[1]) return streams;

    const datas = JSON.parse(safeAtob(dm[1]));
    const mediaJson = abyssDecryptMedia(
      datas.media,
      datas.user_id + ":" + datas.slug + ":" + datas.md5_id
    );
    const media = JSON.parse(mediaJson);
    const mp4 = media && media.mp4;
    if (!mp4 || !Array.isArray(mp4.sources)) return streams;

    const domains = Array.isArray(mp4.domains) ? mp4.domains : [];
    const fristDatas = Array.isArray(mp4.fristDatas) ? mp4.fristDatas : [];
    const findFristData = (src) =>
      fristDatas.find(
        (f) =>
          f &&
          f.url &&
          f.partSize &&
          Number(f.size) === Number(src.size) &&
          Number(f.res_id) === Number(src.res_id) &&
          (!f.codec || String(f.codec).toLowerCase() === String(src.codec || "h264").toLowerCase())
      ) || null;
    const hasFristData = (src) => Boolean(findFristData(src));
    const hasR2Source = (src) =>
      Boolean(src && src.url && src.path && Number(src.partSize) > 0 && /^https?:\/\//i.test(src.url));
    // Group mirrors by resolution label; prioritize official AbyssCDN order (R2 > fristDatas > smaller size)
    const groupsByLabel = {};
    const labelList = [];
    for (let i = 0; i < mp4.sources.length; i++) {
      const s = mp4.sources[i];
      if (!s || !s.size) continue;
      const lbl = String(s.label || "HD");
      const qNum = parseInt(lbl, 10);
      if (!isNaN(qNum) && qNum < 720) continue; // Only 720p and above
      if (!groupsByLabel[lbl]) {
        groupsByLabel[lbl] = [];
        labelList.push(lbl);
      }
      groupsByLabel[lbl].push(s);
    }

    const orderVal = (lbl) => {
      const n = parseInt(String(lbl), 10);
      return isNaN(n) ? 0 : n;
    };
    labelList.sort((a, b) => orderVal(b) - orderVal(a));

    const audioTag = metaInfo.audioLabel ? " • " + metaInfo.audioLabel : "";

    for (let i = 0; i < labelList.length; i++) {
      const lbl = labelList[i];
      let list = groupsByLabel[lbl] || [];
      const nonAv1 = list.filter((x) => String(x.codec || "").toLowerCase() !== "av1");
      if (nonAv1.length > 0) list = nonAv1;
      const active = list.filter((x) => x.status);
      if (active.length > 0) list = active;

      list = list.slice().sort((a, b) => {
        const ra = hasR2Source(a) ? 2 : hasFristData(a) ? 1 : 0;
        const rb = hasR2Source(b) ? 2 : hasFristData(b) ? 1 : 0;
        if (rb !== ra) return rb - ra;
        return Number(a.size || 0) - Number(b.size || 0);
      });

      const seenSub = {};
      const cands = [];
      for (let j = 0; j < list.length; j++) {
        const src = list[j];
        const isR2 = hasR2Source(src);
        const dom =
          domains.find((d) => src.sub && d.indexOf(src.sub) !== -1) || domains[0];
        if (!isR2 && !dom) continue;
        const key = (isR2 ? src.path : src.sub || dom) + ":" + src.res_id + ":" + src.size;
        if (seenSub[key]) continue;
        seenSub[key] = true;
        const fd = findFristData(src);
        const fallbackDom = dom || String(src.url).replace(/^https?:\/\//i, "").split("/")[0];
        const urlPath =
          "/mp4/" +
          datas.md5_id +
          "/" +
          src.res_id +
          "/" +
          src.size +
          "?v=" +
          datas.slug;
        const enc = abyssEncryptSoraPath(urlPath, src.size);
        const mp4Url = "https://" + fallbackDom + "/sora/" + src.size + "/" + enc;

        let localProxyHint;
        if (isR2) {
          const r2Base =
            String(src.url).replace(/\/+$/, "") + "/" + String(src.path).replace(/^\/+/, "");
          const r2File = String(src.path).split("/").pop() || "";
          localProxyHint = {
            enabled: true,
            mode: "abyss-cdn",
            abyssType: "r2",
            totalSize: Number(src.size),
            partSize: Number(src.partSize),
            baseUrl: r2Base,
            headDecryptKey: r2File,
            contentType: "video/mp4",
            headers: {
              "User-Agent": USER_AGENT,
              Referer: "https://abysscdn.com/",
            },
          };
        } else {
          localProxyHint = {
            enabled: true,
            mode: "abyss-cdn",
            abyssType: "chunk",
            totalSize: Number(src.size),
            partSize: 2097152,
            baseUrl: "https://" + dom,
            abyssMd5Id: String(datas.md5_id),
            abyssResId: Number(src.res_id),
            contentType: "video/mp4",
            headers: {
              "User-Agent": USER_AGENT,
              Referer: "https://abysscdn.com/",
            },
          };
          if (fd) {
            localProxyHint.firstDataUrl = fd.url;
            localProxyHint.firstDataSize = Number(fd.partSize);
          }
        }

        cands.push({ src, mp4Url, isR2, localProxyHint });
        if (isR2 || cands.length >= 2) break;
      }
      if (cands.length === 0) continue;

      const hasMulti = cands.length > 1;
      for (let k = 0; k < cands.length; k++) {
        const src = cands[k].src;
        const mp4Url = cands[k].mp4Url;
        const isR2 = cands[k].isR2;
        const localProxyHint = cands[k].localProxyHint;
        const qual = String(src.label || "HD");
        const codecTag = String(src.codec || "h264").toUpperCase();
        const sizeStr = formatBytes(src.size);
        const mirrorTag = hasMulti ? " #" + (k + 1) : "";
        const cdnBadge = isR2 ? " ⚡" : "";
        const titleLines = [
          metaInfo.displayTitle,
          "HX Server" +
            (isR2 ? " ⚡ CDN" : "") +
            mirrorTag +
            " • MP4 " +
            codecTag +
            (sizeStr ? " • " + sizeStr : "") +
            audioTag,
        ];

        streams.push({
          name: "Nothing-P • STP\n" + qual + cdnBadge + mirrorTag,
          title: titleLines.join("\n"),
          url: mp4Url,
          behaviorHints: {
            notWebReady: true,
            bingeGroup: "stp-" + metaInfo.slug + "-hx-" + qual,
            proxyHeaders: {
              request: {
                "User-Agent": USER_AGENT,
                Referer: "https://abysscdn.com/",
              },
            },
            localProxy: localProxyHint,
          },
        });
      }
    }
  } catch (_) {}
  return streams;
}

async function resolveLoadVidStreams(providerUrl, session, metaInfo) {
  const streams = [];
  try {
    const res = await fetch(providerUrl, {
      headers: {
        "User-Agent": USER_AGENT,
        Accept: "text/html,application/xhtml+xml,*/*;q=0.8",
        Referer: session.baseUrl + "/",
      },
    });
    if (!res.ok) return streams;
    const html = await res.text();
    const directUrlMatch = html.match(/videoUrl:\s*'([^']+)'/);
    const csrfMatch = html.match(/name="csrf-token"\s+content="([^"]+)"/i);
    const tokenMatch = html.match(/videoToken:\s*'([^']+)'/);
    const hashMatch = html.match(/videoHash:\s*'([^']+)'/);

    const audioTag = metaInfo.audioLabel ? " • " + metaInfo.audioLabel : "";

    if (directUrlMatch && directUrlMatch[1] && /\.m3u8/i.test(directUrlMatch[1])) {
      streams.push({
        name: "Nothing-P • STP\nHLS",
        title: metaInfo.displayTitle + "\nLV Server • HLS" + audioTag,
        url: directUrlMatch[1],
        behaviorHints: {
          notWebReady: false,
          bingeGroup: "stp-" + metaInfo.slug + "-lv",
          localProxy: {
            enabled: true,
            mode: "hls-rewrite",
            autoUnwrapTs: true,
            headers: {
              "User-Agent": USER_AGENT,
              Referer: "https://cdn.loadvid.com/",
            },
          },
        },
      });
      return streams;
    }

    if (csrfMatch && tokenMatch && hashMatch) {
      const cookies = extractCookiesForLoadVid(res.headers.get("set-cookie") || "");
      const r2 = await fetch("https://cdn.loadvid.com/videos/resolve-token", {
        method: "POST",
        headers: {
          "User-Agent": USER_AGENT,
          "Content-Type": "application/json",
          "X-CSRF-TOKEN": csrfMatch[1],
          Accept: "application/vnd.apple.mpegurl,*/*",
          Origin: "https://cdn.loadvid.com",
          Referer: providerUrl,
          Cookie: cookies,
        },
        body: JSON.stringify({ token: tokenMatch[1], hash: hashMatch[1] }),
      });
      if (r2.ok) {
        const m3u8Text = await r2.text();
        if (m3u8Text && m3u8Text.indexOf("#EXTM3U") !== -1) {
          const dataUrl =
            "data:application/vnd.apple.mpegurl;base64," +
            safeBtoa(bytesToLatin1(utf8ToBytes(m3u8Text)));
          streams.push({
            name: "Nothing-P • STP\nHLS",
            title: metaInfo.displayTitle + "\nLV Server • HLS" + audioTag,
            url: dataUrl,
            behaviorHints: {
              notWebReady: false,
              bingeGroup: "stp-" + metaInfo.slug + "-lv",
            },
          });
        }
      }
    }
  } catch (_) {}
  return streams;
}

async function resolveVsmovStreams(providerUrl, metaInfo) {
  const streams = [];
  try {
    const m = providerUrl.match(/^(https?:\/\/[^/]+)\/video\/([a-zA-Z0-9-]+)/i);
    if (!m) return streams;
    const vsOrigin = m[1];
    const uuid = m[2];
    const masterUrl = vsOrigin + "/stream/" + uuid + "/master.m3u8";
    const audioTag = metaInfo.audioLabel ? " • " + metaInfo.audioLabel : "";
    streams.push({
      name: "Nothing-P • STP\nVS HLS",
      title: metaInfo.displayTitle + "\nVS Server • HLS" + audioTag,
      url: masterUrl,
      behaviorHints: {
        notWebReady: false,
        bingeGroup: "stp-" + metaInfo.slug + "-vs",
        localProxy: {
          enabled: true,
          mode: "hls-rewrite",
          autoUnwrapTs: true,
          headers: {
            "User-Agent": USER_AGENT,
            Referer: vsOrigin + "/",
          },
        },
      },
    });
  } catch (_) {}
  return streams;
}

async function resolveVidHoldStreams(providerUrl, metaInfo) {
  const streams = [];
  try {
    const m = providerUrl.match(/^(https?:\/\/[^/]+)\/e\/([a-zA-Z0-9_-]+)/i);
    if (!m) return streams;
    const vhOrigin = m[1];
    const code = m[2];
    const m3u8Url = vhOrigin + "/api/stream/" + code;
    const audioTag = metaInfo.audioLabel ? " • " + metaInfo.audioLabel : "";
    streams.push({
      name: "Nothing-P • STP\nVH HLS",
      title: metaInfo.displayTitle + "\nVH Server • HLS" + audioTag,
      url: m3u8Url,
      behaviorHints: {
        notWebReady: false,
        bingeGroup: "stp-" + metaInfo.slug + "-vh",
        localProxy: {
          enabled: true,
          mode: "hls-rewrite",
          headers: {
            "User-Agent": USER_AGENT,
            Referer: vhOrigin + "/e/" + code,
          },
        },
      },
    });
  } catch (_) {}
  return streams;
}

async function resolveOkRuStreams(providerUrl, metaInfo) {
  const streams = [];
  try {
    const res = await fetch(providerUrl, {
      headers: { "User-Agent": USER_AGENT, Accept: "text/html,*/*;q=0.8" },
    });
    if (!res.ok) return streams;
    const html = await res.text();
    const dm = html.match(/data-options="([^"]+)"/i);
    if (!dm || !dm[1]) return streams;
    const opts = JSON.parse(decodeHtml(dm[1]));
    const rawMeta = opts && opts.flashvars ? opts.flashvars.metadata : null;
    const meta =
      typeof rawMeta === "string"
        ? JSON.parse(rawMeta)
        : rawMeta && typeof rawMeta === "object"
          ? rawMeta
          : null;
    if (!meta) return streams;
    const hlsUrl = meta.ondemandHls || meta.hlsManifestUrl || "";
    const audioTag = metaInfo.audioLabel ? " • " + metaInfo.audioLabel : "";
    if (hlsUrl) {
      streams.push({
        name: "Nothing-P • STP\nOK HLS",
        title: metaInfo.displayTitle + "\nOK Server • HLS" + audioTag,
        url: hlsUrl,
        behaviorHints: {
          notWebReady: false,
          bingeGroup: "stp-" + metaInfo.slug + "-ok",
          localProxy: {
            enabled: true,
            mode: "hls-rewrite",
            headers: { "User-Agent": USER_AGENT, Referer: "https://ok.ru/" },
          },
        },
      });
    }
  } catch (_) {}
  return streams;
}

async function resolveGanJingStreams(providerUrl, metaInfo) {
  const streams = [];
  try {
    const res = await fetch(providerUrl, {
      headers: { "User-Agent": USER_AGENT, Accept: "text/html,*/*;q=0.8" },
    });
    if (!res.ok) return streams;
    const html = await res.text();
    const m = html.match(/https?:\/\/[^"'\s\\<>]+master\.m3u8[^"'\s\\<>]*/i);
    if (!m || !m[0]) return streams;
    const audioTag = metaInfo.audioLabel ? " • " + metaInfo.audioLabel : "";
    streams.push({
      name: "Nothing-P • STP\nGJ HLS",
      title: metaInfo.displayTitle + "\nGJ Server • HLS" + audioTag,
      url: m[0],
      behaviorHints: {
        notWebReady: false,
        bingeGroup: "stp-" + metaInfo.slug + "-gj",
        localProxy: {
          enabled: true,
          mode: "hls-rewrite",
          headers: { "User-Agent": USER_AGENT, Referer: "https://www.ganjingworld.com/" },
        },
      },
    });
  } catch (_) {}
  return streams;
}

async function resolveNguonCStreams(providerUrl, metaInfo) {
  const streams = [];
  try {
    const cleanUrl = String(providerUrl || "").replace(/[?&]autoplay=1\b/i, "");
    const m = cleanUrl.match(/^(https?:\/\/[^/]+)\//i);
    if (!m) return streams;
    const ncOrigin = m[1];
    const safariUa =
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
    const res = await fetch(cleanUrl, {
      method: "POST",
      headers: {
        "User-Agent": safariUa,
        "Content-Type": "application/json",
        Accept: "*/*",
        Origin: ncOrigin,
        Referer: cleanUrl,
        "Sec-Fetch-Dest": "empty",
        "Sec-Fetch-Mode": "cors",
        "Sec-Fetch-Site": "same-origin",
      },
      body: JSON.stringify({
        action: "bootstrap",
        referrer: FALLBACK_MAIN_URL + "/",
        frame_origins: [FALLBACK_MAIN_URL],
        request_grant: true,
        playlist_format: "hls",
        pretty_url: true,
        path_chunks: true,
        bootstrap_format: "json",
      }),
    });
    if (!res.ok) return streams;
    const data = await res.json();
    const playlistUrl = data && data.preissued && data.preissued.playlist;
    if (!playlistUrl) return streams;

    const audioTag = metaInfo.audioLabel ? " • " + metaInfo.audioLabel : "";
    streams.push({
      name: "Nothing-P • STP\nNC HLS",
      title: metaInfo.displayTitle + "\nNC Server • HLS" + audioTag,
      url: playlistUrl,
      behaviorHints: {
        notWebReady: false,
        bingeGroup: "stp-" + metaInfo.slug + "-nc",
        proxyHeaders: {
          request: {
            "User-Agent": safariUa,
            Referer: ncOrigin + "/",
          },
        },
        localProxy: {
          enabled: true,
          mode: "hls-rewrite",
          autoUnwrapTs: true,
          headers: {
            "User-Agent": safariUa,
            Referer: ncOrigin + "/",
          },
        },
      },
    });
  } catch (_) {}
  return streams;
}

async function resolveF4Stream(providerUrl, session, metaInfo) {
  const streams = [];
  try {
    const embedUrl = String(providerUrl || "").trim();
    if (!embedUrl) return streams;
    const safariUa =
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
    const refBase =
      (session && session.baseUrl ? session.baseUrl : FALLBACK_MAIN_URL) + "/";

    const r1 = await fetch(embedUrl, {
      headers: {
        "User-Agent": safariUa,
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        Referer: refBase,
        "Sec-Fetch-Dest": "iframe",
        "Sec-Fetch-Mode": "navigate",
        "Sec-Fetch-Site": "cross-site",
      },
    });
    if (!r1.ok) return streams;
    const finalEmbedUrl = r1.url && /^https?:\/\//i.test(r1.url) ? r1.url : embedUrl;
    const om = finalEmbedUrl.match(/^(https?:\/\/[^/]+)/i);
    if (!om) return streams;
    const f4sOrigin = om[1];

    const html = await r1.text();
    let apiPath = "";
    const apiMatch = html.match(/data-api="([^"]+)"/i);
    if (apiMatch && apiMatch[1]) {
      apiPath = decodeHtml(apiMatch[1]);
    } else {
      const vidMatch = html.match(/data-video-id="([^"]+)"/i);
      if (vidMatch && vidMatch[1]) apiPath = "/api/play/" + vidMatch[1];
    }
    if (!apiPath) return streams;

    const sep = apiPath.indexOf("?") === -1 ? "?" : "&";
    const baseApi = /^https?:\/\//i.test(apiPath) ? apiPath : f4sOrigin + apiPath;
    const apiUrl =
      baseApi + sep + "ab=0&ad=1&n=1&sb=1&r=" + encodeURIComponent(refBase);

    const apiHeaders = {
      "User-Agent": safariUa,
      Accept: "application/json",
      Referer: finalEmbedUrl,
      Origin: f4sOrigin,
      "Sec-Fetch-Dest": "empty",
      "Sec-Fetch-Mode": "cors",
      "Sec-Fetch-Site": "same-origin",
    };
    const sc = r1.headers && r1.headers.get ? r1.headers.get("set-cookie") : "";
    if (sc) apiHeaders.Cookie = String(sc).split(";")[0];

    const r2 = await fetch(apiUrl, { headers: apiHeaders });
    if (!r2.ok) return streams;
    const data = await r2.json();
    const rawStream = data && (data.src || data.url);
    if (!rawStream) return streams;
    const streamUrl = /^https?:\/\//i.test(rawStream)
      ? rawStream
      : f4sOrigin + rawStream;
    const isFile = data.type === "file" || /\.mp4(?:$|\?)/i.test(streamUrl);
    const audioTag = metaInfo.audioLabel ? " • " + metaInfo.audioLabel : "";

    streams.push({
      name: "Nothing-P • STP\n" + (isFile ? "FS MP4" : "FS HLS"),
      title:
        metaInfo.displayTitle +
        "\nFS / F4S Server • " +
        (isFile ? "MP4" : "HLS") +
        audioTag,
      url: streamUrl,
      behaviorHints: {
        notWebReady: isFile,
        bingeGroup: "stp-" + metaInfo.slug + "-fs",
        localProxy: {
          enabled: true,
          mode: isFile ? "http-headers" : "hls-rewrite",
          autoUnwrapTs: !isFile,
          headers: {
            "User-Agent": safariUa,
            Referer: f4sOrigin + "/",
          },
        },
      },
    });
  } catch (_) {}
  return streams;
}

async function resolveBloggerStreams(providerUrl, metaInfo) {
  const streams = [];
  try {
    const cleanUrl = String(providerUrl || "").replace(/[?&]autoplay=1\b/i, "");
    const res = await fetch(cleanUrl, {
      headers: { "User-Agent": USER_AGENT, Accept: "text/html,*/*;q=0.8" },
    });
    if (!res.ok) return streams;
    const sc = res.headers && res.headers.get ? res.headers.get("set-cookie") : "";
    const cookie = sc ? String(sc).split(";")[0] : "";
    const rawHtml = await res.text();
    const decoded = rawHtml
      .replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
      .replace(/\\\//g, "/")
      .replace(/&amp;/g, "&")
      .replace(/&quot;/g, '"');
    const urlMatches =
      decoded.match(/https:\/\/[a-z0-9.-]+\.googlevideo\.com\/videoplayback\?[^"'\s<>\\\]]+/gi) || [];
    const byItag = {};
    const itagList = [];
    for (let i = 0; i < urlMatches.length; i++) {
      const u = urlMatches[i];
      const im = u.match(/[?&]itag=(\d+)/);
      if (!im) continue; // skip SABR URLs without itag
      const itag = parseInt(im[1], 10);
      if (itag !== 22 && itag !== 37) continue; // Only 720p (22) & 1080p (37)
      if (!byItag[itag]) {
        byItag[itag] = u;
        itagList.push(itag);
      }
    }
    const order = [37, 22];
    itagList.sort((a, b) => {
      const ia = order.indexOf(a);
      const ib = order.indexOf(b);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    });
    const audioTag = metaInfo.audioLabel ? " • " + metaInfo.audioLabel : "";
    const limit = Math.min(itagList.length, 2);
    for (let i = 0; i < limit; i++) {
      const itag = itagList[i];
      const qLabel = itag === 37 ? "1080p" : "720p";
      const hdrs = {
        "User-Agent": USER_AGENT,
        Referer: "https://www.blogger.com/",
      };
      if (cookie) hdrs.Cookie = cookie;
      streams.push({
        name: "Nothing-P • STP\nBG " + qLabel,
        title: metaInfo.displayTitle + "\nBG Server • " + qLabel + " MP4" + audioTag,
        url: byItag[itag],
        behaviorHints: {
          notWebReady: true,
          bingeGroup: "stp-" + metaInfo.slug + "-bg-" + qLabel,
          localProxy: {
            enabled: true,
            mode: "http-headers",
            contentType: "video/mp4",
            headers: hdrs,
          },
        },
      });
    }
  } catch (_) {}
  return streams;
}

async function resolveVkStreams(providerUrl, metaInfo) {
  const streams = [];
  try {
    const cleanUrl = decodeHtml(String(providerUrl || ""));
    const oidM = cleanUrl.match(/[?&]oid=(-?\d+)/i);
    const idM = cleanUrl.match(/[?&]id=(\d+)/i);
    if (!oidM || !idM) return streams;
    const vidKey = oidM[1] + "_" + idM[1];
    const res = await fetch("https://vk.com/al_video.php?act=show", {
      method: "POST",
      headers: {
        "User-Agent": USER_AGENT,
        "Content-Type": "application/x-www-form-urlencoded",
        "X-Requested-With": "XMLHttpRequest",
        Referer: "https://vk.com/video" + vidKey,
      },
      body: "act=show&al=1&autoplay=0&video=" + encodeURIComponent(vidKey),
    });
    if (!res.ok) return streams;
    const text = await res.text();
    const unesc = (u) => u.replace(/\\\//g, "/").replace(/\\u0026/g, "&");
    const hlsM = text.match(/"hls(?:_ondemand)?"\s*:\s*"(https?:[^"]+)"/i);
    const audioTag = metaInfo.audioLabel ? " • " + metaInfo.audioLabel : "";
    if (hlsM && hlsM[1]) {
      streams.push({
        name: "Nothing-P • STP\nVK HLS",
        title: metaInfo.displayTitle + "\nVK Server • HLS" + audioTag,
        url: unesc(hlsM[1]),
        behaviorHints: {
          notWebReady: false,
          bingeGroup: "stp-" + metaInfo.slug + "-vk",
          localProxy: {
            enabled: true,
            mode: "hls-rewrite",
            autoUnwrapTs: true,
            headers: { "User-Agent": USER_AGENT, Referer: "https://vk.com/" },
          },
        },
      });
      return streams;
    }
    const mp4Re = /"(?:url|mp4_)(\d+)"\s*:\s*"(https?:[^"]+)"/gi;
    let m;
    const mp4s = [];
    while ((m = mp4Re.exec(text)) !== null) {
      const q = parseInt(m[1], 10);
      if (q >= 720) mp4s.push({ q, u: unesc(m[2]) });
    }
    mp4s.sort((a, b) => b.q - a.q);
    if (mp4s.length > 0) {
      const best = mp4s[0];
      streams.push({
        name: "Nothing-P • STP\nVK " + best.q + "p",
        title: metaInfo.displayTitle + "\nVK Server • " + best.q + "p MP4" + audioTag,
        url: best.u,
        behaviorHints: {
          notWebReady: true,
          bingeGroup: "stp-" + metaInfo.slug + "-vk",
          localProxy: {
            enabled: true,
            mode: "http-headers",
            contentType: "video/mp4",
            headers: { "User-Agent": USER_AGENT, Referer: "https://vk.com/" },
          },
        },
      });
    }
  } catch (_) {}
  return streams;
}

async function resolveGoogleDriveStreams(providerUrl, metaInfo) {
  const streams = [];
  try {
    const cleanUrl = String(providerUrl || "");
    const idM =
      cleanUrl.match(/\/file\/d\/([a-zA-Z0-9_-]+)/i) ||
      cleanUrl.match(/[?&]id=([a-zA-Z0-9_-]+)/i);
    if (!idM || !idM[1]) return streams;
    const fileId = idM[1];
    let dlUrl =
      "https://drive.usercontent.google.com/download?id=" +
      encodeURIComponent(fileId) +
      "&export=download&confirm=t";

    const probe = await fetch(dlUrl, {
      headers: { "User-Agent": USER_AGENT, Range: "bytes=0-63" },
    });
    const ct =
      probe.headers && probe.headers.get
        ? String(probe.headers.get("content-type") || "").toLowerCase()
        : "";
    let ok = (probe.status === 200 || probe.status === 206) && ct.indexOf("text/html") === -1;

    if (!ok && ct.indexOf("text/html") !== -1) {
      const html = await probe.text();
      const uuidM = html.match(/name="uuid"\s+value="([^"]+)"/i);
      if (uuidM && uuidM[1]) {
        dlUrl += "&uuid=" + encodeURIComponent(uuidM[1]);
        const probe2 = await fetch(dlUrl, {
          headers: { "User-Agent": USER_AGENT, Range: "bytes=0-63" },
        });
        const ct2 =
          probe2.headers && probe2.headers.get
            ? String(probe2.headers.get("content-type") || "").toLowerCase()
            : "";
        ok = (probe2.status === 200 || probe2.status === 206) && ct2.indexOf("text/html") === -1;
      }
    }
    if (!ok) return streams;

    const audioTag = metaInfo.audioLabel ? " • " + metaInfo.audioLabel : "";
    streams.push({
      name: "Nothing-P • STP\nGR Direct",
      title: metaInfo.displayTitle + "\nGR Server • Google Drive" + audioTag,
      url: dlUrl,
      behaviorHints: {
        notWebReady: true,
        bingeGroup: "stp-" + metaInfo.slug + "-gr",
        proxyHeaders: {
          request: { "User-Agent": USER_AGENT },
        },
        localProxy: {
          enabled: false,
        },
      },
    });
  } catch (_) {}
  return streams;
}

// ============================================================
// Cross-Addon TMDB / IMDb Resolution with Identity Hard-Gate
// ============================================================

async function fetchTmdbMetadata(tmdbId, mediaType, env) {
  const base = ((env && env.tmdbBaseUrl) || DEFAULT_TMDB_BASE).replace(/\/+$/, "");
  const keys = [
    env && env.tmdbPrimaryKey,
    env && env.tmdbFallbackKey,
    DEFAULT_TMDB_KEY,
  ].filter(Boolean);
  const endpoint = mediaType === "series" ? "tv" : "movie";

  for (let i = 0; i < keys.length; i++) {
    try {
      const urlVi =
        base + "/" + endpoint + "/" + tmdbId + "?api_key=" + encodeURIComponent(keys[i]) + "&language=vi-VN";
      const res = await fetch(urlVi, { headers: { "User-Agent": USER_AGENT } });
      if (!res.ok) continue;
      const d = await res.json();
      const title = d.title || d.name || "";
      const origTitle = d.original_title || d.original_name || "";
      const date = d.release_date || d.first_air_date || "";
      const year = date ? date.slice(0, 4) : "";
      if (title || origTitle) {
        return { title, origTitle, year, mediaType };
      }
    } catch (_) {}
  }
  return null;
}

async function fetchImdbToTmdb(imdbId, mediaType, env) {
  const base = ((env && env.tmdbBaseUrl) || DEFAULT_TMDB_BASE).replace(/\/+$/, "");
  const keys = [
    env && env.tmdbPrimaryKey,
    env && env.tmdbFallbackKey,
    DEFAULT_TMDB_KEY,
  ].filter(Boolean);

  for (let i = 0; i < keys.length; i++) {
    try {
      const url =
        base +
        "/find/" +
        encodeURIComponent(imdbId) +
        "?api_key=" +
        encodeURIComponent(keys[i]) +
        "&external_source=imdb_id&language=vi-VN";
      const res = await fetch(url, { headers: { "User-Agent": USER_AGENT } });
      if (!res.ok) continue;
      const d = await res.json();
      const arr =
        mediaType === "series"
          ? (d.tv_results && d.tv_results.length ? d.tv_results : d.movie_results)
          : (d.movie_results && d.movie_results.length ? d.movie_results : d.tv_results);
      if (arr && arr.length > 0) {
        const hit = arr[0];
        return {
          title: hit.title || hit.name || "",
          origTitle: hit.original_title || hit.original_name || "",
          year: (hit.release_date || hit.first_air_date || "").slice(0, 4),
          mediaType,
        };
      }
    } catch (_) {}
  }

  // Fallback to Cinemeta
  try {
    const cmType = mediaType === "series" ? "series" : "movie";
    const r = await fetch(
      "https://v3-cinemeta.strem.io/meta/" + cmType + "/" + encodeURIComponent(imdbId) + ".json",
      { headers: { "User-Agent": USER_AGENT } }
    );
    if (r.ok) {
      const d = await r.json();
      const m = d && d.meta;
      if (m && m.name) {
        const ym = String(m.releaseInfo || m.year || "").match(/(19|20)\d{2}/);
        return {
          title: m.name,
          origTitle: m.name,
          year: ym ? ym[0] : "",
          mediaType,
        };
      }
    }
  } catch (_) {}
  return null;
}

async function searchSiteCandidates(session, query) {
  const results = [];
  const seen = {};
  const q = String(query || "").trim();
  if (!q) return results;

  // 1. Live search JSON API
  try {
    const r = await fetchSiteText(
      session,
      "/wp-admin/admin-ajax.php?action=stp_live_search&keyword=" + encodeURIComponent(q),
      session.baseUrl + "/"
    );
    if (r.ok && r.text) {
      const json = JSON.parse(r.text);
      const list = json && json.data && Array.isArray(json.data.results) ? json.data.results : [];
      for (let i = 0; i < list.length; i++) {
        const item = list[i];
        const slug = extractSlugFromHref(item.url || "");
        if (!slug || seen[slug]) continue;
        seen[slug] = true;
        results.push({
          slug,
          title: decodeHtml(item.clean_title || item.title || ""),
          status: decodeHtml(item.status || ""),
          poster: resolvePosterUrl(item.thumb || "", session.baseUrl),
        });
      }
    }
  } catch (_) {}

  // 2. HTML search fallback
  if (results.length < 3) {
    try {
      const r = await fetchSiteText(
        session,
        "/?s=" + encodeURIComponent(q),
        session.baseUrl + "/"
      );
      if (r.ok && r.text) {
        const cards = parseCatalogCards(r.text, session.baseUrl, "movie");
        for (let i = 0; i < cards.length; i++) {
          const slug = cards[i].id.replace(/^stp:/, "");
          if (seen[slug]) continue;
          seen[slug] = true;
          results.push({
            slug,
            title: cards[i].name,
            status: cards[i].description || "",
            poster: cards[i].poster,
          });
        }
      }
    } catch (_) {}
  }

  return results;
}

function scoreCandidate(cand, metaQuery, seasonNum) {
  const candNorm = normalizeMatchText(cand.title + " " + cand.slug.replace(/-/g, " "));
  const qNorms = [
    normalizeMatchText(metaQuery.title),
    normalizeMatchText(metaQuery.origTitle),
  ].filter(Boolean);
  if (!candNorm || qNorms.length === 0) return 0;

  let bestTokenScore = 0;
  for (let i = 0; i < qNorms.length; i++) {
    const qn = qNorms[i];
    if (candNorm === qn) {
      bestTokenScore = Math.max(bestTokenScore, 100);
      continue;
    }
    if (candNorm.indexOf(qn) !== -1 || qn.indexOf(candNorm) !== -1) {
      bestTokenScore = Math.max(bestTokenScore, 80);
    }
    const qTokens = qn.split(" ").filter((t) => t.length >= 2);
    if (qTokens.length > 0) {
      let matched = 0;
      for (let j = 0; j < qTokens.length; j++) {
        if (candNorm.indexOf(qTokens[j]) !== -1) matched++;
      }
      const ratio = matched / qTokens.length;
      if (ratio >= 0.6) {
        bestTokenScore = Math.max(bestTokenScore, Math.round(ratio * 75));
      }
    }
  }
  if (bestTokenScore < 50) return 0;

  let score = bestTokenScore;
  const isSeriesCand = guessItemType(cand.status, cand.slug, "movie") === "series";
  if ((metaQuery.mediaType === "series") === isSeriesCand) {
    score += 15;
  } else {
    score -= 20;
  }

  // Season matching for multi-season Vietnamese titles (e.g. "Phần 2")
  if (metaQuery.mediaType === "series" && seasonNum > 1) {
    const pMatch = foldVietnamese(cand.title).match(/(?:phan|season|mua)\s*(\d+)/i);
    if (pMatch && parseInt(pMatch[1], 10) === seasonNum) {
      score += 25;
    } else if (pMatch && parseInt(pMatch[1], 10) !== seasonNum) {
      score -= 35;
    }
  }

  return score;
}

async function resolveExternalToSlug(session, metaQuery, seasonNum) {
  const queries = [];
  if (metaQuery.title) {
    if (metaQuery.mediaType === "series" && seasonNum > 1) {
      queries.push(metaQuery.title + " Phần " + seasonNum);
    }
    queries.push(metaQuery.title);
  }
  if (metaQuery.origTitle && metaQuery.origTitle !== metaQuery.title) {
    queries.push(metaQuery.origTitle);
  }

  const allCands = [];
  const seen = {};
  for (let i = 0; i < queries.length; i++) {
    const list = await searchSiteCandidates(session, queries[i]);
    for (let j = 0; j < list.length; j++) {
      if (!seen[list[j].slug]) {
        seen[list[j].slug] = true;
        allCands.push(list[j]);
      }
    }
    if (allCands.length >= 6) break;
  }

  let best = null;
  let bestScore = 0;
  for (let i = 0; i < allCands.length; i++) {
    const sc = scoreCandidate(allCands[i], metaQuery, seasonNum);
    if (sc > bestScore) {
      bestScore = sc;
      best = allCands[i];
    }
  }

  if (!best || bestScore < 60) return null;

  // Identity Hard-Gate: verify year on detail page if query has a year
  if (metaQuery.year) {
    const dRes = await fetchSiteText(
      session,
      "/xem-phim/" + encodeURIComponent(best.slug) + "/",
      session.baseUrl + "/"
    );
    if (dRes.ok && dRes.text) {
      const detail = parseDetailPage(dRes.text, best.slug, session.baseUrl);
      if (detail.year) {
        const diff = Math.abs(parseInt(detail.year, 10) - parseInt(metaQuery.year, 10));
        if (diff > 2 && metaQuery.mediaType === "movie") {
          return null;
        }
      }
      return { slug: best.slug, detail };
    }
  }

  return { slug: best.slug, detail: null };
}

// ============================================================
// Stremio Addon Handlers: Catalog, Meta, Stream
// ============================================================

async function handleCatalog({ type, id, catalogId, extra }) {
  try {
    const session = await bootstrapSession();
    const catId = catalogId || id || "stp_movies";
    const search = extra && extra.search ? String(extra.search).trim() : "";
    const skip = extra && extra.skip ? parseInt(extra.skip, 10) || 0 : 0;
    const page = Math.floor(skip / PAGE_SIZE) + 1;
    const defaultType = type === "series" ? "series" : "movie";

    if (search) {
      const searchPath =
        page > 1
          ? "/page/" + page + "/?s=" + encodeURIComponent(search)
          : "/?s=" + encodeURIComponent(search);
      const r = await fetchSiteText(session, searchPath, session.baseUrl + "/");
      if (r.ok && r.text) {
        const cards = parseCatalogCards(r.text, session.baseUrl, defaultType);
        if (cards.length > 0) return { metas: cards };
      }
      // Fallback to live search JSON if HTML search returned empty
      if (page === 1) {
        const list = await searchSiteCandidates(session, search);
        return {
          metas: list.map((it) => ({
            id: "stp:" + it.slug,
            type: guessItemType(it.status, it.slug, defaultType),
            name: it.title,
            poster: it.poster,
            posterShape: "poster",
            description: it.status || undefined,
          })),
        };
      }
      return { metas: [] };
    }

    const basePath = CATALOG_PATHS[catId] || CATALOG_PATHS.stp_movies;
    const pagePath = page > 1 ? basePath + "page/" + page + "/" : basePath;
    const r = await fetchSiteText(session, pagePath, session.baseUrl + "/");
    if (!r.ok || !r.text) return { metas: [] };
    return { metas: parseCatalogCards(r.text, session.baseUrl, defaultType) };
  } catch (_) {
    return { metas: [] };
  }
}

async function handleMeta({ type, id }) {
  try {
    const rawId = String(id || "");
    const parts = rawId.split(":");
    const slug = parts[0].toLowerCase() === "stp" ? parts[1] : parts[0];
    if (!slug) return { meta: null };

    const session = await bootstrapSession();
    const detailPath = "/xem-phim/" + encodeURIComponent(slug) + "/";
    const dRes = await fetchSiteText(session, detailPath, session.baseUrl + "/");
    if (!dRes.ok || !dRes.text) return { meta: null };

    const detail = parseDetailPage(dRes.text, slug, session.baseUrl);
    const metaType = detail.isSeries ? "series" : (type === "series" ? "series" : "movie");

    const meta = {
      id: "stp:" + slug,
      type: metaType,
      name: detail.title,
      poster: detail.poster,
      background: detail.poster,
      posterShape: "poster",
      description: detail.description,
      releaseInfo: detail.year || undefined,
      imdbRating: detail.imdbRating || undefined,
      genres: detail.genres.length ? detail.genres : undefined,
    };

    if (metaType === "series") {
      // Fetch first watch page to obtain full episode list
      let watchPath = detail.watchPath;
      if (!watchPath) {
        const firstSrv = detail.servers[0] || "hx";
        watchPath = detailPath + "tap-1-" + firstSrv + "-server";
      }
      const wRes = await fetchSiteText(session, watchPath, session.baseUrl + detailPath);
      if (wRes.ok && wRes.text) {
        const parsedWatch = parseWatchPage(wRes.text);
        if (parsedWatch.episodes.length > 0) {
          meta.videos = mapEpisodesToVideos(slug, parsedWatch.episodes);
        }
      }
      // Fallback: synthesize episode list from currentEp if watch page had none
      if ((!meta.videos || meta.videos.length === 0) && /^\d+$/.test(detail.currentEp)) {
        const total = parseInt(detail.currentEp, 10);
        const videos = [];
        for (let ep = 1; ep <= total; ep++) {
          videos.push({
            id: "stp:" + slug + ":1:" + ep,
            title: "Tập " + ep,
            season: 1,
            episode: ep,
          });
        }
        meta.videos = videos;
      }
    }

    return { meta };
  } catch (_) {
    return { meta: null };
  }
}

async function handleStream({ type, id, env }) {
  try {
    const session = await bootstrapSession();
    const isSeries = type === "series" || type === "tv";
    const stremioType = isSeries ? "series" : "movie";
    let parts = String(id || "").split(":");
    const prefix = (parts[0] || "").toLowerCase();

    let slug = "";
    let seasonNum = 1;
    let episodeNum = 1;
    let preloadedDetail = null;

    if (prefix === "stp") {
      slug = String(parts[1] || "").trim();
      if (isSeries) {
        seasonNum = parseInt(parts[2] || "1", 10);
        episodeNum = parseInt(parts[3] || "1", 10) || 1;
      }
    } else if (prefix === "tmdb") {
      const tmdbId = parseInt(parts[1] || "", 10);
      if (!tmdbId) return { streams: [] };
      if (isSeries) {
        seasonNum = parseInt(parts[2] || "1", 10) || 1;
        episodeNum = parseInt(parts[3] || "1", 10) || 1;
      }
      const tmdbMeta = await fetchTmdbMetadata(tmdbId, stremioType, env);
      if (!tmdbMeta) return { streams: [] };
      const mapped = await resolveExternalToSlug(session, tmdbMeta, seasonNum);
      if (!mapped) return { streams: [] };
      slug = mapped.slug;
      preloadedDetail = mapped.detail;
    } else if (prefix === "imdb" || /^tt\d+$/i.test(prefix)) {
      const isImdbPrefix = prefix === "imdb";
      const imdbId = isImdbPrefix ? parts[1] || "" : parts[0];
      if (isSeries) {
        seasonNum = parseInt((isImdbPrefix ? parts[2] : parts[1]) || "1", 10) || 1;
        episodeNum = parseInt((isImdbPrefix ? parts[3] : parts[2]) || "1", 10) || 1;
      }
      const imdbMeta = await fetchImdbToTmdb(imdbId, stremioType, env);
      if (!imdbMeta) return { streams: [] };
      const mapped = await resolveExternalToSlug(session, imdbMeta, seasonNum);
      if (!mapped) return { streams: [] };
      slug = mapped.slug;
      preloadedDetail = mapped.detail;
    } else {
      slug = prefix;
    }

    if (!slug) return { streams: [] };

    const detailPath = "/xem-phim/" + encodeURIComponent(slug) + "/";
    let detail = preloadedDetail;
    if (!detail) {
      const dRes = await fetchSiteText(session, detailPath, session.baseUrl + "/");
      if (!dRes.ok || !dRes.text) return { streams: [] };
      detail = parseDetailPage(dRes.text, slug, session.baseUrl);
    }

    // Build ordered server watch URLs for this movie/episode
    const serverCodes =
      detail.servers && detail.servers.length > 0 ? detail.servers.slice() : ["hx", "lv"];
    const rankSrv = (s) => {
      const k = String(s || "").toLowerCase();
      if (k === "kp") return 0;
      if (k === "nc") return 1;
      if (k === "fs" || k === "f4s") return 2;
      if (k === "hx") return 3;
      if (k === "lv") return 4;
      if (k === "vs") return 5;
      if (k === "vh") return 6;
      if (k === "ok") return 7;
      if (k === "vk") return 8;
      if (k === "gj") return 9;
      if (k === "gr") return 10;
      if (k === "bg") return 11;
      if (k === "yt") return 12;
      return 15;
    };
    serverCodes.sort((a, b) => rankSrv(a) - rankSrv(b));

    const epTag = isSeries ? String(episodeNum) : "Full";
    const candidateWatchPaths = [];
    const seenPath = {};
    const addPath = (p) => {
      if (!p) return;
      const norm = p.replace(/^https?:\/\/[^/]+/i, "");
      if (!seenPath[norm]) {
        seenPath[norm] = true;
        candidateWatchPaths.push(norm);
      }
    };

    // Start with the official watch link for movies so dropdown discovers exact episode slugs (e.g. tap-Tập%20Full-vs-server)
    if (!isSeries && detail.watchPath) {
      addPath(detail.watchPath);
    }
    for (let i = 0; i < serverCodes.length; i++) {
      const code = String(serverCodes[i]).toLowerCase();
      if (code === "vc" || code === "fm" || code === "dl" || code === "sn") continue;
      addPath(detailPath + "tap-" + epTag + "-" + code + "-server");
    }

    const displayTitle = isSeries
      ? detail.title + " • Tập " + episodeNum
      : detail.title;
    const metaInfo = {
      slug,
      displayTitle,
      audioLabel: detail.audioLabel,
    };

    const allStreams = [];
    const visitedEmbeds = {};

    for (let i = 0; i < candidateWatchPaths.length; i++) {
      const wPath = candidateWatchPaths[i];
      const wRes = await fetchSiteText(session, wPath, session.baseUrl + detailPath);
      if (!wRes.ok || !wRes.text) continue;
      const parsed = parseWatchPage(wRes.text);

      // Discover all servers listed in dropdown for this episode
      for (let j = 0; j < parsed.servers.length; j++) {
        const sc = parsed.servers[j].code;
        if (sc !== "vc" && sc !== "fm" && sc !== "dl" && sc !== "sn") {
          addPath(parsed.servers[j].path);
        }
      }

      if (!parsed.embedPhpPath || visitedEmbeds[parsed.embedPhpPath]) continue;
      visitedEmbeds[parsed.embedPhpPath] = true;

      const providerUrl = await resolveEmbedPhp(
        session,
        parsed.embedPhpPath,
        session.baseUrl + wPath
      );
      if (!providerUrl) continue;

      if (/abysscdn\.com/i.test(providerUrl)) {
        const hxStreams = await resolveAbyssStreams(providerUrl, session, metaInfo);
        for (let k = 0; k < hxStreams.length; k++) allStreams.push(hxStreams[k]);
      } else if (/loadvid\.com/i.test(providerUrl)) {
        const lvStreams = await resolveLoadVidStreams(providerUrl, session, metaInfo);
        for (let k = 0; k < lvStreams.length; k++) allStreams.push(lvStreams[k]);
      } else if (/streamc\.xyz\/embed\.php/i.test(providerUrl)) {
        const ncStreams = await resolveNguonCStreams(providerUrl, metaInfo);
        for (let k = 0; k < ncStreams.length; k++) allStreams.push(ncStreams[k]);
      } else if (/(?:[a-z0-9-]+\.)?(?:f4scdn\.com|f4splay\.vip|f4stream\.com|f4s\.top)\/e\//i.test(providerUrl)) {
        const fsStreams = await resolveF4Stream(providerUrl, session, metaInfo);
        for (let k = 0; k < fsStreams.length; k++) allStreams.push(fsStreams[k]);
      } else if (/streamvsmov\.com\/video\//i.test(providerUrl)) {
        const vsStreams = await resolveVsmovStreams(providerUrl, metaInfo);
        for (let k = 0; k < vsStreams.length; k++) allStreams.push(vsStreams[k]);
      } else if (/vidhold\.com\/e\//i.test(providerUrl)) {
        const vhStreams = await resolveVidHoldStreams(providerUrl, metaInfo);
        for (let k = 0; k < vhStreams.length; k++) allStreams.push(vhStreams[k]);
      } else if (/ok\.ru\/videoembed\//i.test(providerUrl)) {
        const okStreams = await resolveOkRuStreams(providerUrl, metaInfo);
        for (let k = 0; k < okStreams.length; k++) allStreams.push(okStreams[k]);
      } else if (/(?:vk\.com|vkvideo\.ru)\/video_ext\.php/i.test(providerUrl)) {
        const vkStreams = await resolveVkStreams(providerUrl, metaInfo);
        for (let k = 0; k < vkStreams.length; k++) allStreams.push(vkStreams[k]);
      } else if (/ganjingworld\.com\/embed\//i.test(providerUrl)) {
        const gjStreams = await resolveGanJingStreams(providerUrl, metaInfo);
        for (let k = 0; k < gjStreams.length; k++) allStreams.push(gjStreams[k]);
      } else if (/blogger\.com\/video\.g/i.test(providerUrl)) {
        const bgStreams = await resolveBloggerStreams(providerUrl, metaInfo);
        for (let k = 0; k < bgStreams.length; k++) allStreams.push(bgStreams[k]);
      } else if (/drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?)/i.test(providerUrl)) {
        const grStreams = await resolveGoogleDriveStreams(providerUrl, metaInfo);
        for (let k = 0; k < grStreams.length; k++) allStreams.push(grStreams[k]);
      } else if (/(?:youtube\.com\/embed\/|youtu\.be\/)([a-zA-Z0-9_-]{11})/i.test(providerUrl)) {
        const ym = providerUrl.match(/(?:youtube\.com\/embed\/|youtu\.be\/)([a-zA-Z0-9_-]{11})/i);
        if (ym && ym[1]) {
          allStreams.push({
            name: "Nothing-P • STP\nYT",
            title:
              displayTitle +
              "\nYT Server • YouTube" +
              (detail.audioLabel ? " • " + detail.audioLabel : ""),
            ytId: ym[1],
            behaviorHints: { notWebReady: false, bingeGroup: "stp-" + slug + "-yt" },
          });
        }
      } else if (/\.m3u8(?:$|\?)/i.test(providerUrl)) {
        const cleanM3u8 = providerUrl.replace(/[?&]autoplay=1\b/i, "");
        const srvLabel = /kkphim/i.test(cleanM3u8) ? "KP Server" : "Direct HLS";
        allStreams.push({
          name: "Nothing-P • STP\n" + (/kkphim/i.test(cleanM3u8) ? "KP 1080p" : "HLS"),
          title: displayTitle + "\n" + srvLabel + " • HLS" + (detail.audioLabel ? " • " + detail.audioLabel : ""),
          url: cleanM3u8,
          behaviorHints: {
            notWebReady: false,
            bingeGroup: "stp-" + slug + "-hls",
            localProxy: {
              enabled: true,
              mode: "hls-rewrite",
              autoUnwrapTs: true,
              headers: { "User-Agent": USER_AGENT, Referer: session.baseUrl + "/" },
            },
          },
        });
      } else if (/\.mp4(?:$|\?)/i.test(providerUrl)) {
        allStreams.push({
          name: "Nothing-P • STP\nMP4",
          title: displayTitle + "\nDirect MP4" + (detail.audioLabel ? " • " + detail.audioLabel : ""),
          url: providerUrl,
          behaviorHints: {
            notWebReady: true,
            bingeGroup: "stp-" + slug + "-mp4",
            localProxy: {
              enabled: true,
              mode: "http-headers",
              contentType: "video/mp4",
              headers: { "User-Agent": USER_AGENT, Referer: session.baseUrl + "/" },
            },
          },
        });
      }
    }

    return { streams: allStreams };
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
