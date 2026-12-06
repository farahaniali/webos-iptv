/**
 * MKV & Stream Track Extraction Service (Client-Side)
 *
 * Extracts embedded subtitle and audio track information from:
 * 1. Xtream Codes API metadata (get_vod_info / get_series_info info.audio & info.subtitles)
 * 2. Matroska/MKV/WebM binary headers via EBML element parsing & byte scanning
 * 3. Attached subtitle files (.srt/.ass) inside MKV Attachments
 * 4. Cluster block demuxing for S_TEXT/UTF8 and S_TEXT/ASS subtitle cues
 */

import { parseSRTCues } from './subtitles.js';
import { subtitleNameFromUrl } from './xtream.js';

// ──────────────────────────────────────────────────────────────
// Matroska EBML element IDs (exact spec values, unsigned 32-bit)
// ──────────────────────────────────────────────────────────────
export const EBML = {
  EBML_HEADER:     0x1A45DFA3,
  Segment:         0x18538067,
  SeekHead:        0x114D9B74,
  Seek:            0x4DBB,
  SeekID:          0x53AB,
  SeekPosition:    0x53AC,
  Info:            0x1549A966,
  Tracks:          0x1654AE6B,
  TrackEntry:      0xAE,
  TrackNumber:     0xD7,
  TrackUID:        0x73C5,
  TrackType:       0x83,
  FlagDefault:     0x88,
  FlagForced:      0x55AA,
  Name:            0x536E,
  Language:        0x22B59C,
  LanguageIETF:    0x22B59D,
  CodecID:         0x86,
  CodecName:       0x258688,
  CodecPrivate:    0x63A2,
  Cluster:         0x1F43B675,
  Timestamp:       0xE7,
  SimpleBlock:     0xA3,
  BlockGroup:      0xA0,
  Block:           0xA1,
  BlockDuration:   0x9B,
  Attachments:     0x1941A469,
  AttachedFile:    0x61A7,
  FileName:        0x466E,
  FileMimeType:    0x4660,
  FileData:        0x465C,
  FileUID:         0x46AE,
};

export const TRACK_TYPE = {
  VIDEO: 1,
  AUDIO: 2,
  SUBTITLE: 17,
  BUTTONS: 18,
  CONTROL: 32,
  METADATA: 33,
};

// ──────────────────────────────────────────────────────────────
// Low-level EBML decoding (CRITICAL: preserve ID bit markers)
// ──────────────────────────────────────────────────────────────

/**
 * Read variable-length EBML Element ID.
 * In EBML, Element IDs KEEP their leading length bits.
 */
export function readEbmlId(u8, pos) {
  if (!u8 || pos >= u8.length) return null;
  const b0 = u8[pos];
  if (b0 & 0x80) return { id: b0, len: 1 };
  if (pos + 1 >= u8.length) return null;
  if (b0 & 0x40) return { id: (b0 << 8) | u8[pos + 1], len: 2 };
  if (pos + 2 >= u8.length) return null;
  if (b0 & 0x20) return { id: (b0 << 16) | (u8[pos + 1] << 8) | u8[pos + 2], len: 3 };
  if (pos + 3 >= u8.length) return null;
  if (b0 & 0x10) {
    const id = (((b0 << 24) | (u8[pos + 1] << 16) | (u8[pos + 2] << 8) | u8[pos + 3]) >>> 0);
    return { id, len: 4 };
  }
  return null;
}

/**
 * Read variable-length EBML data size (vint).
 * For data sizes, the marker bit IS stripped.
 * When all remaining bits are 1, it represents an unknown/unbounded size (null).
 */
export function readEbmlSize(u8, pos) {
  if (!u8 || pos >= u8.length) return null;
  const b0 = u8[pos];

  if (b0 & 0x80) {
    const val = b0 & 0x7f;
    return { size: val === 0x7f ? null : val, len: 1 };
  }
  if (pos + 1 >= u8.length) return null;
  if (b0 & 0x40) {
    const val = ((b0 & 0x3f) << 8) | u8[pos + 1];
    return { size: val === 0x3fff ? null : val, len: 2 };
  }
  if (pos + 2 >= u8.length) return null;
  if (b0 & 0x20) {
    const val = ((b0 & 0x1f) << 16) | (u8[pos + 1] << 8) | u8[pos + 2];
    return { size: val === 0x1fffff ? null : val, len: 3 };
  }
  if (pos + 3 >= u8.length) return null;
  if (b0 & 0x10) {
    const val = (((b0 & 0x0f) << 24) | (u8[pos + 1] << 16) | (u8[pos + 2] << 8) | u8[pos + 3]) >>> 0;
    return { size: val === 0x0fffffff ? null : val, len: 4 };
  }

  // 8-byte unknown size (0x01 followed by seven 0xFF) or 64-bit int
  if (b0 === 0x01 && pos + 7 < u8.length) {
    let isUnknown = true;
    for (let k = 1; k <= 7; k++) {
      if (u8[pos + k] !== 0xff) { isUnknown = false; break; }
    }
    if (isUnknown) return { size: null, len: 8 };
    let sz = 0;
    for (let k = 1; k <= 7; k++) {
      sz = sz * 256 + u8[pos + k];
    }
    return { size: sz, len: 8 };
  }

  // Fallback for 5, 6, 7-byte sizes
  for (let numBytes = 5; numBytes <= 8; numBytes++) {
    const mask = 0x80 >> (numBytes - 1);
    if (b0 & mask) {
      if (pos + numBytes - 1 >= u8.length) return null;
      let sz = b0 & (mask - 1);
      for (let k = 1; k < numBytes; k++) {
        sz = sz * 256 + u8[pos + k];
      }
      return { size: sz, len: numBytes };
    }
  }

  return null;
}

function decodeUtf8(u8, offset, length) {
  try {
    return new TextDecoder('utf-8', { fatal: false })
      .decode(u8.subarray(offset, offset + length))
      .replace(/\0/g, '')
      .trim();
  } catch {
    return '';
  }
}

function readUInt(u8, offset, length) {
  let val = 0;
  for (let i = 0; i < length && i < 8; i++) {
    val = val * 256 + u8[offset + i];
  }
  return val;
}

/**
 * Walk EBML elements within [start, end).
 */
export function walkEbml(u8, start, end, visitor) {
  let pos = start;
  while (pos + 1 < end) {
    const idResult = readEbmlId(u8, pos);
    if (!idResult) { pos++; continue; }
    pos += idResult.len;

    if (pos >= end) break;
    const szResult = readEbmlSize(u8, pos);
    if (!szResult) { pos++; continue; }
    pos += szResult.len;

    const dataStart = pos;
    const dataLen = szResult.size !== null ? szResult.size : (end - pos);

    const ret = visitor(idResult.id, dataStart, Math.min(dataLen, end - dataStart), szResult.size);
    if (ret === false) break;

    if (szResult.size !== null) {
      pos += szResult.size;
    } else {
      break;
    }
  }
}

// ──────────────────────────────────────────────────────────────
// Network request helper (supports Range and streams up to maxBytes)
// ──────────────────────────────────────────────────────────────
async function fetchFirstChunk(url, maxBytes = 2 * 1024 * 1024) {
  const isLocalhost =
    typeof window !== 'undefined' &&
    (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');

  const requestUrl = isLocalhost
    ? `/api-proxy?target=${encodeURIComponent(url)}`
    : url;

  try {
    const response = await fetch(requestUrl, {
      headers: { Range: `bytes=0-${maxBytes - 1}` },
    });

    if (!response.ok && response.status !== 206) {
      console.warn(`[MKV Extract] Fetch failed status: ${response.status}`);
      return null;
    }

    if (!response.body) {
      const ab = await response.arrayBuffer();
      return new Uint8Array(ab.slice(0, maxBytes));
    }

    const reader = response.body.getReader();
    const chunks = [];
    let received = 0;

    while (received < maxBytes) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      chunks.push(value);
      received += value.length;
    }

    reader.cancel().catch(() => {});

    const total = Math.min(received, maxBytes);
    const result = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      const toCopy = Math.min(chunk.length, total - offset);
      result.set(chunk.subarray(0, toCopy), offset);
      offset += toCopy;
      if (offset >= total) break;
    }

    return result;
  } catch (e) {
    console.warn('[MKV Extract] Network fetch error:', e.message);
    return null;
  }
}

// ──────────────────────────────────────────────────────────────
// Matroska Tracks & Attachments parsing
// ──────────────────────────────────────────────────────────────

export function parseTracksSection(u8, start, length) {
  const tracks = [];

  walkEbml(u8, start, start + length, (id, dOff, dLen) => {
    if (id !== EBML.TrackEntry) return;

    const entry = {
      trackNumber: 0,
      trackType: 0,
      codecId: '',
      language: 'und',
      name: '',
      flagDefault: 1,
      codecPrivate: null,
    };

    walkEbml(u8, dOff, dOff + dLen, (eid, edOff, edLen) => {
      switch (eid) {
        case EBML.TrackNumber:
          entry.trackNumber = readUInt(u8, edOff, edLen);
          break;
        case EBML.TrackType:
          entry.trackType = readUInt(u8, edOff, edLen);
          break;
        case EBML.CodecID:
          entry.codecId = decodeUtf8(u8, edOff, edLen);
          break;
        case EBML.Language:
          entry.language = decodeUtf8(u8, edOff, edLen) || 'und';
          break;
        case EBML.LanguageIETF:
          entry.languageIETF = decodeUtf8(u8, edOff, edLen);
          break;
        case EBML.Name:
          entry.name = decodeUtf8(u8, edOff, edLen);
          break;
        case EBML.FlagDefault:
          entry.flagDefault = readUInt(u8, edOff, edLen);
          break;
        case EBML.CodecPrivate:
          entry.codecPrivate = u8.slice(edOff, edOff + edLen);
          break;
        default:
          break;
      }
    });

    tracks.push(entry);
  });

  return tracks;
}

export function parseAttachmentsSection(u8, start, length) {
  const files = [];

  walkEbml(u8, start, start + length, (id, dOff, dLen) => {
    if (id !== EBML.AttachedFile) return;

    const file = { name: '', mime: '', uid: 0, data: null };

    walkEbml(u8, dOff, dOff + dLen, (eid, edOff, edLen) => {
      switch (eid) {
        case EBML.FileName:
          file.name = decodeUtf8(u8, edOff, edLen);
          break;
        case EBML.FileMimeType:
          file.mime = decodeUtf8(u8, edOff, edLen);
          break;
        case EBML.FileUID:
          file.uid = readUInt(u8, edOff, edLen);
          break;
        case EBML.FileData:
          file.data = u8.slice(edOff, edOff + edLen);
          break;
        default:
          break;
      }
    });

    if (file.data && file.name) files.push(file);
  });

  return files;
}

// ──────────────────────────────────────────────────────────────
// Main probe function: finds Tracks and Attachments in MKV stream
// ──────────────────────────────────────────────────────────────
export async function probeMkvEmbeddedTracks(mkvUrl) {
  if (!mkvUrl) return null;

  try {
    console.log('[MKV Extract] Probing MKV header:', mkvUrl.substring(0, 90));

    // Fetch up to 512KB (contains all header elements for almost all MKVs)
    const u8 = await fetchFirstChunk(mkvUrl, 512 * 1024);
    if (!u8 || u8.length < 32) {
      console.warn('[MKV Extract] Empty or too small response');
      return null;
    }

    // Check EBML magic header: 1A 45 DF A3
    if (u8[0] !== 0x1a || u8[1] !== 0x45 || u8[2] !== 0xdf || u8[3] !== 0xa3) {
      // Check if magic header exists at a slight offset (some proxy/metadata offset)
      let magicPos = -1;
      for (let k = 0; k < Math.min(u8.length - 4, 1024); k++) {
        if (u8[k] === 0x1a && u8[k + 1] === 0x45 && u8[k + 2] === 0xdf && u8[k + 3] === 0xa3) {
          magicPos = k;
          break;
        }
      }
      if (magicPos === -1) {
        console.log('[MKV Extract] Not an EBML/Matroska container header.');
        return null;
      }
    }

    let parsedTracks = [];
    let parsedAttachments = [];

    // Approach 1: Sequential EBML Tree Walk
    let segmentDataStart = 0;
    let segmentDataEnd = u8.length;

    walkEbml(u8, 0, u8.length, (id, dOff, dLen) => {
      if (id === EBML.Segment) {
        segmentDataStart = dOff;
        segmentDataEnd = dLen > 0 ? dOff + dLen : u8.length;
        return false;
      }
    });

    if (segmentDataStart > 0) {
      walkEbml(u8, segmentDataStart, segmentDataEnd, (id, dOff, dLen) => {
        if (id === EBML.Tracks) {
          parsedTracks = parseTracksSection(u8, dOff, dLen);
        }
        if (id === EBML.Attachments) {
          parsedAttachments = parseAttachmentsSection(u8, dOff, dLen);
        }
      });
    }

    // Approach 2: Direct Byte-Sequence Search (Guaranteed fallback)
    // In Matroska, Tracks ID is 0x16 0x54 0xAE 0x6B
    if (parsedTracks.length === 0) {
      for (let i = 0; i < u8.length - 8; i++) {
        if (u8[i] === 0x16 && u8[i + 1] === 0x54 && u8[i + 2] === 0xae && u8[i + 3] === 0x6b) {
          const sz = readEbmlSize(u8, i + 4);
          if (sz) {
            const dataOffset = i + 4 + sz.len;
            const dataLength = sz.size !== null ? sz.size : (u8.length - dataOffset);
            console.log(`[MKV Extract] Found Tracks via direct scan at offset ${i}, length ${dataLength}`);
            parsedTracks = parseTracksSection(u8, dataOffset, dataLength);
            if (parsedTracks.length > 0) break;
          }
        }
      }
    }

    // Direct search fallback for Attachments: 0x19 0x41 0xA4 0x69
    if (parsedAttachments.length === 0) {
      for (let i = 0; i < u8.length - 8; i++) {
        if (u8[i] === 0x19 && u8[i + 1] === 0x41 && u8[i + 2] === 0xa4 && u8[i + 3] === 0x69) {
          const sz = readEbmlSize(u8, i + 4);
          if (sz) {
            const dataOffset = i + 4 + sz.len;
            const dataLength = sz.size !== null ? sz.size : (u8.length - dataOffset);
            parsedAttachments = parseAttachmentsSection(u8, dataOffset, dataLength);
            if (parsedAttachments.length > 0) break;
          }
        }
      }
    }

    // Classify tracks and check for any early subtitle cues in this header buffer
    const tracks = parsedTracks.map((t) => {
      const kind =
        t.trackType === TRACK_TYPE.SUBTITLE
          ? 'subtitles'
          : t.trackType === TRACK_TYPE.AUDIO
          ? 'audio'
          : t.trackType === TRACK_TYPE.VIDEO
          ? 'video'
          : 'other';

      let cues = null;
      let blobUrl = null;
      if (kind === 'subtitles' && (t.codecId === 'S_TEXT/UTF8' || t.codecId === 'S_TEXT/ASCII' || t.codecId === 'S_TEXT/ASS' || t.codecId === 'S_TEXT/SSA')) {
        const extracted = extractCuesFromBuffer(u8, t.trackNumber, t.codecId, segmentDataStart);
        if (extracted) {
          cues = extracted.cues;
          blobUrl = extracted.blobUrl;
        }
      }

      return {
        ...t,
        kind,
        cues,
        blobUrl,
      };
    });

    const subtitleTracks = tracks.filter((t) => t.kind === 'subtitles');
    const audioTracks = tracks.filter((t) => t.kind === 'audio');

    console.log(
      `[MKV Extract] MKV parsed: ${tracks.length} tracks (${subtitleTracks.length} subs, ${audioTracks.length} audio), ${parsedAttachments.length} attachments`
    );

    return {
      tracks,
      attachments: parsedAttachments,
      hasEmbeddedSubs: subtitleTracks.length > 0,
      hasDubbing: audioTracks.length > 1,
    };
  } catch (e) {
    console.warn('[MKV Extract] probeMkvEmbeddedTracks error:', e.message);
    return null;
  }
}

// ──────────────────────────────────────────────────────────────
// Attachment Subtitle Extraction (.srt / .ass files inside MKV)
// ──────────────────────────────────────────────────────────────
export function extractAttachmentSubtitle(attachment) {
  if (!attachment?.data || !attachment.name) return null;
  try {
    let text = new TextDecoder('utf-8', { fatal: false }).decode(attachment.data);
    if (text.includes('\uFFFD')) {
      text = new TextDecoder('windows-1256', { fatal: false }).decode(attachment.data);
    }
    if (!text || !/\d{2}:\d{2}:\d{2}/.test(text)) return null;

    const vtt = 'WEBVTT\n\n' + text.replace(/([\d]{2}:[\d]{2}:[\d]{2}),([\d]{3})/g, '$1.$2');
    const blobUrl = URL.createObjectURL(new Blob([vtt], { type: 'text/vtt;charset=utf-8' }));
    const cues = parseSRTCues(text);
    return { blobUrl, cues };
  } catch {
    return null;
  }
}

// ──────────────────────────────────────────────────────────────
// Cluster Demuxing: Extract subtitles from SimpleBlock / BlockGroup
// ──────────────────────────────────────────────────────────────
function parseBlockHeader(u8, offset, length) {
  if (offset + 3 >= u8.length) return null;
  const szResult = readEbmlSize(u8, offset);
  if (!szResult) return null;
  const trackNum = szResult.size;
  const after = offset + szResult.len;
  if (after + 2 >= u8.length) return null;
  let timecode = (u8[after] << 8) | u8[after + 1];
  if (timecode & 0x8000) timecode = timecode - 0x10000;
  const dataStart = after + 3;
  return { trackNumber: trackNum, relativeTimecode: timecode, dataStart, dataEnd: offset + length };
}

function msToSrtTime(ms) {
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const ms2 = ms % 1000;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms2).padStart(3, '0')}`;
}

export function extractCuesFromBuffer(u8, trackNumber, codecId = 'S_TEXT/UTF8', segStart = 0) {
  if (!u8 || u8.length === 0) return null;
  const frames = [];

  // Walk clusters and collect blocks for this track
  walkEbml(u8, segStart, u8.length, (id, dOff, dLen) => {
    if (id !== EBML.Cluster) return;

    let clusterTimestamp = 0;

    walkEbml(u8, dOff, dOff + dLen, (cid, cdOff, cdLen) => {
      if (cid === EBML.Timestamp) {
        clusterTimestamp = readUInt(u8, cdOff, cdLen);
        return;
      }
      if (cid === EBML.SimpleBlock) {
        const hdr = parseBlockHeader(u8, cdOff, cdLen);
        if (hdr && hdr.trackNumber === trackNumber) {
          const absTime = clusterTimestamp + hdr.relativeTimecode;
          const payload = u8.slice(hdr.dataStart, hdr.dataEnd);
          if (payload.length > 0) {
            frames.push({ timestamp_ms: absTime, data: payload });
          }
        }
        return;
      }
      if (cid === EBML.BlockGroup) {
        let blockDuration = 0;
        walkEbml(u8, cdOff, cdOff + cdLen, (bid, bdOff, bdLen) => {
          if (bid === EBML.BlockDuration) blockDuration = readUInt(u8, bdOff, bdLen);
          if (bid === EBML.Block) {
            const hdr = parseBlockHeader(u8, bdOff, bdLen);
            if (hdr && hdr.trackNumber === trackNumber) {
              const absTime = clusterTimestamp + hdr.relativeTimecode;
              const payload = u8.slice(hdr.dataStart, hdr.dataEnd);
              if (payload.length > 0) {
                frames.push({ timestamp_ms: absTime, data: payload, duration_ms: blockDuration });
              }
            }
          }
        });
      }
    });
  });

  if (frames.length === 0) return null;

  let srt = '';
  let idx = 1;
  for (let i = 0; i < frames.length; i++) {
    const { timestamp_ms, duration_ms, data } = frames[i];
    let text = new TextDecoder('utf-8', { fatal: false }).decode(data).replace(/\0/g, '').trim();
    if (!text) continue;

    if (codecId === 'S_TEXT/ASS' || codecId === 'S_TEXT/SSA') {
      const parts = text.split(',');
      text = parts.length >= 9
        ? parts.slice(8).join(',').replace(/\{[^}]*\}/g, '').trim()
        : text.replace(/\{[^}]*\}/g, '').trim();
    }

    const end_ms = duration_ms ? timestamp_ms + duration_ms : timestamp_ms + 3500;
    srt += `${idx}\n${msToSrtTime(timestamp_ms)} --> ${msToSrtTime(end_ms)}\n${text}\n\n`;
    idx++;
  }

  if (!srt.trim()) return null;

  const vtt = 'WEBVTT\n\n' + srt.replace(/([\d]{2}:[\d]{2}:[\d]{2}),([\d]{3})/g, '$1.$2');
  const blobUrl = URL.createObjectURL(new Blob([vtt], { type: 'text/vtt;charset=utf-8' }));
  const cues = parseSRTCues(srt);
  return { blobUrl, cues };
}

export async function extractMkvSubtitleTrack(mkvUrl, trackNumber, codecId = 'S_TEXT/UTF8', fetchBytes = 4 * 1024 * 1024) {
  if (codecId === 'S_HDMV/PGS' || codecId === 'S_DVBSUB' || codecId === 'S_VOBSUB') {
    return null;
  }

  try {
    const u8 = await fetchFirstChunk(mkvUrl, fetchBytes);
    if (!u8) return null;

    let segStart = 0;
    walkEbml(u8, 0, u8.length, (id, dOff) => {
      if (id === EBML.Segment) {
        segStart = dOff;
        return false;
      }
    });

    return extractCuesFromBuffer(u8, trackNumber, codecId, segStart);
  } catch (e) {
    console.warn('[MKV Extract] extractMkvSubtitleTrack error:', e.message);
    return null;
  }
}

// ──────────────────────────────────────────────────────────────
// Comprehensive Xtream Codes API track extraction
// ──────────────────────────────────────────────────────────────
export function extractTracksFromXtreamApi(vodInfo) {
  const result = { audio: [], subtitles: [] };
  if (!vodInfo) return result;

  const info = vodInfo.info || vodInfo;
  const movieData = vodInfo.movie_data || {};
  const episodeData = vodInfo.episode_data || {};

  // 1. Audio tracks from info.audio (object from ffprobe: {"0": {...}, "1": {...}} or array)
  const audioSource = info.audio || info.audio_streams || movieData.audio || episodeData.audio;
  if (audioSource) {
    const list = Array.isArray(audioSource) ? audioSource : Object.values(audioSource);
    list.forEach((a, idx) => {
      const lang = (a.tags?.language || a.language || a.lang || '').toLowerCase().slice(0, 3);
      const name =
        a.tags?.title ||
        a.title ||
        a.name ||
        (lang ? `${lang.toUpperCase()} Audio` : `Audio Track ${idx + 1}`);
      result.audio.push({
        id: `xtream-audio-${a.index ?? idx}`,
        name,
        lang: lang || 'und',
        codec: a.codec_name,
        kind: 'audio',
      });
    });
  }

  // 2. Audio channels or dubbing fields
  if (info.dubbing && !result.audio.length) {
    const dubs = String(info.dubbing).split(',').filter(Boolean);
    dubs.forEach((d, idx) => {
      result.audio.push({
        id: `xtream-dub-${idx}`,
        name: d.trim(),
        lang: d.trim().toLowerCase().slice(0, 3),
        kind: 'audio',
      });
    });
  }

  // 3. Subtitles from info.subtitles
  const subSource = info.subtitles || movieData.subtitles || episodeData.subtitles;
  if (subSource) {
    const list = Array.isArray(subSource) ? subSource : Object.values(subSource);
    list.forEach((s, idx) => {
      if (typeof s === 'string') {
        if (/^https?:|\.srt|\.vtt/i.test(s)) {
          result.subtitles.push({
            id: `xtream-sub-url-${idx}`,
            name: subtitleNameFromUrl(s) || `Subtitle ${idx + 1}`,
            lang: 'und',
            src: s,
            kind: 'subtitles',
          });
        } else {
          result.subtitles.push({
            id: `xtream-sub-lang-${idx}`,
            name: `${s.toUpperCase()} Subtitle`,
            lang: s.toLowerCase().slice(0, 3),
            kind: 'subtitles',
          });
        }
      } else if (typeof s === 'object' && s) {
        const lang = (s.tags?.language || s.language || s.lang || '').toLowerCase().slice(0, 3);
        // Prefer real title, then filename from the subtitle URL, then language as last resort
        const name = s.tags?.title || s.title || s.name || subtitleNameFromUrl(s.url || s.src) || (lang ? `${lang.toUpperCase()} Subtitle` : `Subtitle ${idx + 1}`);
        result.subtitles.push({
          id: `xtream-sub-${s.index ?? idx}`,
          name,
          lang: lang || 'und',
          src: s.url || s.src,
          kind: 'subtitles',
        });
      }
    });
  }

  // 4. Subtitle URLs in standard fields
  if (info.subtitle_url || info.external_subtitle || info.suburl) {
    const subUrl = info.subtitle_url || info.external_subtitle || info.suburl;
    result.subtitles.push({
      id: 'xtream-sub-0',
      name: info.subtitle_name || subtitleNameFromUrl(subUrl) || 'External Subtitle',
      lang: info.subtitle_language || 'eng',
      src: subUrl,
      kind: 'subtitles',
    });
  }

  return result;
}
