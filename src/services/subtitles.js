/**
 * Service for fetching external subtitles from OpenSubtitles and converting to WebVTT
 */
import * as pako from 'pako';

const OPENSUBTITLES_BASE = 'https://rest.opensubtitles.org';
const USER_AGENT = 'VLSub 0.10.2';

/**
 * Universal fetch that routes via api-proxy on localhost / dev
 */
async function fetchWithProxy(targetUrl, options = {}) {
  const isBrowserLocalhost =
    window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1';

  const requestUrl = isBrowserLocalhost
    ? `/api-proxy?target=${encodeURIComponent(targetUrl)}`
    : targetUrl;

  return fetch(requestUrl, options);
}

/**
 * Clean media title to remove tags like 1080p, [EN], HD, year, episode markers, etc.
 */
export function cleanMediaTitle(rawTitle) {
  if (!rawTitle) return '';
  let title = String(rawTitle);
  // Remove file extensions
  title = title.replace(/\.(mp4|mkv|avi|ts|m3u8)$/i, '');
  // Remove brackets and content inside [EN], (2022), etc.
  title = title.replace(/\[[^\]]*\]/g, ' ');
  title = title.replace(/\((19|20)\d{2}\)/g, ' ');
  // Remove common release group markers and quality specs
  title = title.replace(/\b(1080p|720p|4k|2160p|uhd|fhd|hd|h264|h265|x264|x265|hevc|web-dl|webrip|bluray|aac|ac3|5\.1)\b/gi, ' ');
  // Strip trailing season/episode suffixes like '- S01E02...', 'S1E2...', 'Season 1 Episode 2...'
  title = title.replace(/[-:]*\s*\bS\d{1,2}\s*E\d{1,2}\b.*$/i, ' ');
  title = title.replace(/[-:]*\s*\bSeason\s*\d+.*$/i, ' ');
  // Replace dots, underscores, dashes with spaces
  title = title.replace(/[._\-]+/g, ' ');
  // Collapse whitespace
  return title.trim().replace(/\s+/g, ' ');
}

/**
 * Search a single language from OpenSubtitles
 */
async function searchSingleLanguage({ title, lang, season, episode }) {
  const cleaned = cleanMediaTitle(title);
  if (!cleaned) return [];

  const queryStr = cleaned.toLowerCase().trim().replace(/['"`]/g, '').replace(/\s+/g, '+');
  const encodedQuery = encodeURIComponent(queryStr).replace(/%2B/gi, '+');

  const executeSearch = async (withEpSeason = true) => {
    const parts = [];
    if (withEpSeason && episode !== undefined && episode !== null && episode !== '') {
      parts.push(`episode-${encodeURIComponent(episode)}`);
    }
    parts.push(`query-${encodedQuery}`);
    if (withEpSeason && season !== undefined && season !== null && season !== '') {
      parts.push(`season-${encodeURIComponent(season)}`);
    }
    parts.push(`sublanguageid-${lang}`);

    const targetUrl = `${OPENSUBTITLES_BASE}/search/${parts.join('/')}`;

    try {
      const res = await fetchWithProxy(targetUrl, {
        headers: {
          'User-Agent': USER_AGENT,
        },
      });

      if (!res.ok) {
        console.warn(`[Subtitles] API returned status ${res.status} for lang ${lang}`);
        return [];
      }

      const data = await res.json();
      if (!Array.isArray(data)) return [];

      return data.map((item) => ({
        id: item.IDSubtitleFile || item.IDSubtitle || item.SubFileName,
        fileName: item.SubFileName,
        language: item.LanguageName || (lang === 'per' ? 'Persian' : 'English'),
        langCode: lang, // 'eng' or 'per'
        downloadUrl: item.SubDownloadLink,
        rating: item.SubRating,
        downloads: item.SubDownloadsCnt,
        season: item.SeriesSeason,
        episode: item.SeriesEpisode,
        movieName: item.MovieName || item.MovieReleaseName,
      }));
    } catch (err) {
      console.error(`[Subtitles] Search failed for ${lang}:`, err);
      return [];
    }
  };

  let results = await executeSearch(true);
  // If search with season/episode returned no results, try fallback with title query only
  if ((!results || results.length === 0) && (season !== undefined || episode !== undefined)) {
    results = await executeSearch(false);
  }
  return results || [];
}

/**
 * Search OpenSubtitles for movies or TV episodes across requested languages
 * @param {Object} query
 * @param {string} query.title - movie or series title
 * @param {string} [query.lang='eng,per'] - comma-separated language codes ('eng', 'per', or 'eng,per')
 * @param {number|string} [query.season] - optional season number
 * @param {number|string} [query.episode] - optional episode number
 */
export async function searchSubtitles({ title, lang = 'eng,per', season, episode }) {
  const langList = lang.split(',').map((l) => l.trim()).filter(Boolean);
  if (langList.length === 0) langList.push('eng', 'per');

  // OpenSubtitles REST API requires separate queries for each language
  const promises = langList.map((singleLang) =>
    searchSingleLanguage({ title, lang: singleLang, season, episode })
  );

  const results = await Promise.all(promises);
  return results.flat();
}

/**
 * Convert raw SRT text to WebVTT format
 */
export function srtToVtt(srtText) {
  if (!srtText) return 'WEBVTT\n\n';
  const normalized = srtText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const vttTiming = normalized.replace(
    /(\d{2}:\d{2}:\d{2}),(\d{3})/g,
    (match, p1, p2) => `${p1}.${p2}`
  );
  return 'WEBVTT\n\n' + vttTiming.trim();
}

/**
 * Parse raw SRT into array of subtitle cue objects:
 * [{ start: Number, end: Number, text: String }]
 */
export function parseSRTCues(srtText) {
  if (!srtText) return [];
  const cues = [];
  const normalized = srtText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  const blocks = normalized.split(/\n\s*\n/);

  function toSeconds(timeStr) {
    if (!timeStr) return 0;
    const parts = timeStr.trim().split(':');
    if (parts.length < 3) return 0;
    const [h, m, rest] = parts;
    const secParts = rest.split(/[,.]/);
    const s = secParts[0] || '0';
    const ms = secParts[1] || '0';
    return (
      parseInt(h, 10) * 3600 +
      parseInt(m, 10) * 60 +
      parseInt(s, 10) +
      parseInt(ms.padEnd(3, '0').slice(0, 3), 10) / 1000
    );
  }

  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    if (lines.length >= 2) {
      // Find the line containing the timecode arrow -->
      const timeIndex = lines.findIndex((l) => l.includes('-->'));
      if (timeIndex !== -1) {
        const timeMatch = lines[timeIndex].match(/(\d{2}:\d{2}:\d{2}[,.]\d{3})\s*-->\s*(\d{2}:\d{2}:\d{2}[,.]\d{3})/);
        if (timeMatch) {
          const text = lines.slice(timeIndex + 1).join('\n');
          if (text) {
            cues.push({
              start: toSeconds(timeMatch[1]),
              end: toSeconds(timeMatch[2]),
              text,
            });
          }
        }
      }
    }
  }
  return cues;
}

/**
 * Downloads a gzipped SRT from OpenSubtitles, decompresses it, auto-detects charset
 * (UTF-8 or Windows-1256 for Persian), and returns both a WebVTT Blob URL and parsed cues.
 */
export async function downloadAndConvertSubtitle(downloadUrl) {
  if (!downloadUrl) throw new Error('No download URL provided');

  const res = await fetchWithProxy(downloadUrl);
  if (!res.ok) throw new Error(`Download failed with HTTP ${res.status}`);

  const arrayBuffer = await res.arrayBuffer();
  let decompressedBytes;

  try {
    // Attempt gzip decompression via pako
    decompressedBytes = pako.ungzip(new Uint8Array(arrayBuffer));
  } catch (e) {
    // If not gzipped, use raw bytes
    decompressedBytes = new Uint8Array(arrayBuffer);
  }

  // Auto-detect UTF-8 vs Windows-1256 (common for Persian legacy SRTs)
  let srtText = '';
  const utf8Text = new TextDecoder('utf-8', { fatal: false }).decode(decompressedBytes);
  if (!utf8Text.includes('\uFFFD')) {
    srtText = utf8Text;
  } else {
    try {
      srtText = new TextDecoder('windows-1256').decode(decompressedBytes);
    } catch (e) {
      srtText = utf8Text;
    }
  }

  const cues = parseSRTCues(srtText);
  const vttText = srtToVtt(srtText);
  const blob = new Blob([vttText], { type: 'text/vtt;charset=utf-8' });
  const blobUrl = URL.createObjectURL(blob);

  return { blobUrl, cues, rawText: srtText };
}
