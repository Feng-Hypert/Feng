      // =========================================================================
      // MULTI-FORMAT EMBEDDED COVER & LRC LYRICS PARSER (MP3 / FLAC / M4A)
      // =========================================================================
      function decodeTagBytes(bytes, encoding) {
        if (!bytes || !bytes.length) return '';
        try {
          if (encoding === 1 || encoding === 2) {
            const isBE = encoding === 2 && !(bytes[0] === 0xff && bytes[1] === 0xfe);
            return new TextDecoder(isBE ? 'utf-16be' : 'utf-16').decode(bytes).replace(/\0/g, '').trim();
          }
          if (encoding === 3) {
            return new TextDecoder('utf-8').decode(bytes).replace(/\0/g, '').trim();
          }
          try {
            return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/\0/g, '').trim();
          } catch {
            try {
              return new TextDecoder('gb18030').decode(bytes).replace(/\0/g, '').trim();
            } catch {
              return new TextDecoder('latin1').decode(bytes).replace(/\0/g, '').trim();
            }
          }
        } catch {
          return '';
        }
      }

      function findNullTerminator(bytes, start, isUtf16) {
        if (isUtf16) {
          for (let i = start; i + 1 < bytes.length; i += 2) {
            if (bytes[i] === 0 && bytes[i + 1] === 0) return i;
          }
          return bytes.length;
        }
        for (let i = start; i < bytes.length; i++) {
          if (bytes[i] === 0) return i;
        }
        return bytes.length;
      }

      function removeUnsyncBytes(bytes) {
        const out = new Uint8Array(bytes.length);
        let j = 0;
        for (let i = 0; i < bytes.length; i++) {
          out[j++] = bytes[i];
          if (bytes[i] === 0xff && i + 1 < bytes.length && bytes[i + 1] === 0x00) {
            i++;
          }
        }
        return out.subarray(0, j);
      }

      function detectImageMimeAndOffset(bytes, startOffset = 0) {
        const limit = Math.min(bytes.length, startOffset + 128);
        for (let i = startOffset; i < limit; i++) {
          if (i + 2 < bytes.length && bytes[i] === 0xff && bytes[i + 1] === 0xd8 && bytes[i + 2] === 0xff) {
            return { mime: 'image/jpeg', offset: i };
          }
          if (i + 3 < bytes.length && bytes[i] === 0x89 && bytes[i + 1] === 0x50 && bytes[i + 2] === 0x4e && bytes[i + 3] === 0x47) {
            return { mime: 'image/png', offset: i };
          }
          if (i + 3 < bytes.length && bytes[i] === 0x47 && bytes[i + 1] === 0x49 && bytes[i + 2] === 0x46 && bytes[i + 3] === 0x38) {
            return { mime: 'image/gif', offset: i };
          }
          if (
            i + 11 < bytes.length &&
            bytes[i] === 0x52 && bytes[i + 1] === 0x49 && bytes[i + 2] === 0x46 && bytes[i + 3] === 0x46 &&
            bytes[i + 8] === 0x57 && bytes[i + 9] === 0x45 && bytes[i + 10] === 0x42 && bytes[i + 11] === 0x50
          ) {
            return { mime: 'image/webp', offset: i };
          }
          if (i + 1 < bytes.length && bytes[i] === 0x42 && bytes[i + 1] === 0x4d) {
            return { mime: 'image/bmp', offset: i };
          }
        }
        return null;
      }

      function bytesToNormalizedCoverDataUrl(imgBytes, mime = 'image/jpeg') {
        return new Promise((resolve) => {
          if (!imgBytes || imgBytes.length < 32) return resolve('');
          const tryDecode = (rawBytes) =>
            new Promise((res) => {
              try {
                const blob = new Blob([rawBytes], { type: mime || 'image/jpeg' });
                const url = URL.createObjectURL(blob);
                const img = new Image();
                img.onload = () => {
                  try {
                    const maxDim = 360;
                    let w = img.naturalWidth || img.width || 360;
                    let h = img.naturalHeight || img.height || 360;
                    if (w > maxDim || h > maxDim) {
                      const ratio = Math.min(maxDim / w, maxDim / h);
                      w = Math.round(w * ratio);
                      h = Math.round(h * ratio);
                    }
                    const canvas = document.createElement('canvas');
                    canvas.width = w;
                    canvas.height = h;
                    const ctx = canvas.getContext('2d');
                    ctx.drawImage(img, 0, 0, w, h);
                    URL.revokeObjectURL(url);
                    const outMime = mime === 'image/png' ? 'image/png' : 'image/jpeg';
                    res(canvas.toDataURL(outMime, 0.78));
                  } catch {
                    URL.revokeObjectURL(url);
                    res('');
                  }
                };
                img.onerror = () => {
                  URL.revokeObjectURL(url);
                  res('');
                };
                img.src = url;
              } catch {
                res('');
              }
            });

          tryDecode(imgBytes).then(async (dataUrl) => {
            if (dataUrl) return resolve(dataUrl);
            const cleaned = removeUnsyncBytes(imgBytes);
            if (cleaned.length !== imgBytes.length) {
              const retryUrl = await tryDecode(cleaned);
              if (retryUrl) return resolve(retryUrl);
            }
            resolve('');
          });
        });
      }

      function decodeSyltFrame(bytes, encoding) {
        if (!bytes || bytes.length < 7) return '';
        let pos = 6;
        const isUtf16 = encoding === 1 || encoding === 2;
        const descEnd = findNullTerminator(bytes, pos, isUtf16);
        pos = descEnd + (isUtf16 ? 2 : 1);

        const lines = [];
        while (pos < bytes.length) {
          const textStart = pos;
          const textEnd = findNullTerminator(bytes, pos, isUtf16);
          pos = textEnd + (isUtf16 ? 2 : 1);
          if (pos + 4 > bytes.length) break;
          const lineText = decodeTagBytes(bytes.subarray(textStart, textEnd), encoding).replace(/\r?\n/g, ' ').trim();
          const ms = ((bytes[pos] << 24) >>> 0) + (bytes[pos + 1] << 16) + (bytes[pos + 2] << 8) + bytes[pos + 3];
          pos += 4;
          if (lineText) {
            const min = Math.floor(ms / 60000);
            const sec = Math.floor((ms % 60000) / 1000);
            const cs = Math.floor((ms % 1000) / 10);
            lines.push(`[${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(cs).padStart(2, '0')}]${lineText}`);
          }
        }
        return lines.join('\n');
      }

      function isValidId3v2FrameId(bytes, offset, majorVer) {
        const len = majorVer === 2 ? 3 : 4;
        if (offset + len > bytes.length) return false;
        for (let i = 0; i < len; i++) {
          const c = bytes[offset + i];
          const isUpper = c >= 0x41 && c <= 0x5a;
          const isDigit = c >= 0x30 && c <= 0x39;
          if (!isUpper && !isDigit) return false;
        }
        return true;
      }

      function extractFourDigitYear(raw) {
        const m = String(raw || '').match(/\b(19\d{2}|20\d{2})\b/);
        return m ? m[1] : '';
      }

      function parseId3v2(bytes) {
        const result = { title: '', artist: '', album: '', year: '', lrc: '', coverBytes: null, coverMime: 'image/jpeg', coverPriority: -1 };
        if (bytes.length < 10) return result;
        if (bytes[0] !== 0x49 || bytes[1] !== 0x44 || bytes[2] !== 0x33) return result;

        const majorVer = bytes[3];
        const flags = bytes[5];
        const tagSize =
          ((bytes[6] & 0x7f) << 21) |
          ((bytes[7] & 0x7f) << 14) |
          ((bytes[8] & 0x7f) << 7) |
          (bytes[9] & 0x7f);

        const maxEnd = Math.min(bytes.length, 10 + tagSize);
        let tagBody = bytes.subarray(10, maxEnd);
        if (flags & 0x80) {
          tagBody = removeUnsyncBytes(tagBody);
        }

        let pos = 0;
        if (flags & 0x40) {
          if (majorVer === 3 && tagBody.length >= 4) {
            const extSize = ((tagBody[0] << 24) >>> 0) + (tagBody[1] << 16) + (tagBody[2] << 8) + tagBody[3];
            pos += 4 + extSize;
          } else if (majorVer === 4 && tagBody.length >= 4) {
            const extSize =
              ((tagBody[0] & 0x7f) << 21) |
              ((tagBody[1] & 0x7f) << 14) |
              ((tagBody[2] & 0x7f) << 7) |
              (tagBody[3] & 0x7f);
            pos += extSize;
          }
        }

        const headerLen = majorVer === 2 ? 6 : 10;
        while (pos + headerLen <= tagBody.length) {
          if (tagBody[pos] === 0x00) break;

          let frameId = '';
          let frameSize = 0;
          let frameFlags2 = 0;

          if (majorVer === 2) {
            frameId = String.fromCharCode(tagBody[pos], tagBody[pos + 1], tagBody[pos + 2]);
            frameSize = (tagBody[pos + 3] << 16) + (tagBody[pos + 4] << 8) + tagBody[pos + 5];
          } else {
            frameId = String.fromCharCode(tagBody[pos], tagBody[pos + 1], tagBody[pos + 2], tagBody[pos + 3]);
            frameFlags2 = tagBody[pos + 9];
            const rawU32 = ((tagBody[pos + 4] << 24) >>> 0) + (tagBody[pos + 5] << 16) + (tagBody[pos + 6] << 8) + tagBody[pos + 7];
            if (majorVer === 4) {
              const syncSafe =
                ((tagBody[pos + 4] & 0x7f) << 21) |
                ((tagBody[pos + 5] & 0x7f) << 14) |
                ((tagBody[pos + 6] & 0x7f) << 7) |
                (tagBody[pos + 7] & 0x7f);
              if (
                rawU32 !== syncSafe &&
                pos + headerLen + rawU32 <= tagBody.length &&
                (pos + headerLen + rawU32 === tagBody.length ||
                  tagBody[pos + headerLen + rawU32] === 0x00 ||
                  isValidId3v2FrameId(tagBody, pos + headerLen + rawU32, majorVer))
              ) {
                frameSize = rawU32;
              } else {
                frameSize = syncSafe;
              }
            } else {
              frameSize = rawU32;
            }
          }

          if (frameSize <= 0 || pos + headerLen + frameSize > tagBody.length) break;

          let frameData = tagBody.subarray(pos + headerLen, pos + headerLen + frameSize);
          pos += headerLen + frameSize;

          if (majorVer === 4) {
            if (frameFlags2 & 0x02) {
              frameData = removeUnsyncBytes(frameData);
            }
            if ((frameFlags2 & 0x01) && frameData.length > 4) {
              frameData = frameData.subarray(4);
            }
          }

          if (!frameData.length) continue;

          if (frameId === 'TIT2' || frameId === 'TT2') {
            result.title = decodeTagBytes(frameData.subarray(1), frameData[0]) || result.title;
          } else if (frameId === 'TPE1' || frameId === 'TP1') {
            result.artist = decodeTagBytes(frameData.subarray(1), frameData[0]) || result.artist;
          } else if (frameId === 'TALB' || frameId === 'TAL') {
            result.album = decodeTagBytes(frameData.subarray(1), frameData[0]) || result.album;
          } else if (frameId === 'TYER' || frameId === 'TDRC' || frameId === 'TYE') {
            const yr = extractFourDigitYear(decodeTagBytes(frameData.subarray(1), frameData[0]));
            if (yr) result.year = yr;
          } else if (frameId === 'TXXX' || frameId === 'TXX') {
            const enc = frameData[0];
            const isUtf16 = enc === 1 || enc === 2;
            const descEnd = findNullTerminator(frameData, 1, isUtf16);
            const desc = decodeTagBytes(frameData.subarray(1, descEnd), enc).toUpperCase();
            const valStart = descEnd + (isUtf16 ? 2 : 1);
            if (valStart < frameData.length && (desc.includes('LYRIC') || desc === 'LRC' || desc.includes('歌词'))) {
              const val = decodeTagBytes(frameData.subarray(valStart), enc);
              if (val && val.length > result.lrc.length) result.lrc = val;
            }
          } else if (frameId === 'USLT' || frameId === 'ULT') {
            if (frameData.length > 4) {
              const enc = frameData[0];
              const isUtf16 = enc === 1 || enc === 2;
              const descEnd = findNullTerminator(frameData, 4, isUtf16);
              const lrcStart = descEnd + (isUtf16 ? 2 : 1);
              if (lrcStart < frameData.length) {
                const lrcText = decodeTagBytes(frameData.subarray(lrcStart), enc);
                if (lrcText && lrcText.length > result.lrc.length) result.lrc = lrcText;
              }
            }
          } else if (frameId === 'SYLT' || frameId === 'SLT') {
            const sylt = decodeSyltFrame(frameData, frameData[0]);
            if (sylt && sylt.includes('[')) result.lrc = sylt;
          } else if (frameId === 'COMM' || frameId === 'COM') {
            if (frameData.length > 4) {
              const enc = frameData[0];
              const isUtf16 = enc === 1 || enc === 2;
              const descEnd = findNullTerminator(frameData, 4, isUtf16);
              const bodyStart = descEnd + (isUtf16 ? 2 : 1);
              if (bodyStart < frameData.length) {
                const commText = decodeTagBytes(frameData.subarray(bodyStart), enc);
                if (commText && /\[\d{1,2}:\d{2}/.test(commText) && commText.length > result.lrc.length) {
                  result.lrc = commText;
                }
              }
            }
          } else if (frameId === 'APIC' || frameId === 'PIC') {
            const enc = frameData[0];
            const isUtf16 = enc === 1 || enc === 2;
            let cursor = 1;
            let mime = 'image/jpeg';
            if (majorVer === 2) {
              const fmt = String.fromCharCode(frameData[1] || 0, frameData[2] || 0, frameData[3] || 0).toUpperCase();
              mime = fmt === 'PNG' ? 'image/png' : 'image/jpeg';
              cursor = 4;
            } else {
              const mimeEnd = findNullTerminator(frameData, 1, false);
              const rawMime = decodeTagBytes(frameData.subarray(1, mimeEnd), 0).toLowerCase();
              if (rawMime.includes('png')) mime = 'image/png';
              else if (rawMime.includes('webp')) mime = 'image/webp';
              else if (rawMime.includes('gif')) mime = 'image/gif';
              cursor = mimeEnd + 1;
            }
            const picType = frameData[cursor] ?? 3;
            cursor += 1;
            const descEnd = findNullTerminator(frameData, cursor, isUtf16);
            cursor = descEnd + (isUtf16 ? 2 : 1);

            const detected = detectImageMimeAndOffset(frameData, cursor);
            const imgStart = detected ? detected.offset : cursor;
            const finalMime = detected ? detected.mime : mime;
            if (imgStart < frameData.length) {
              const priority = picType === 3 ? 10 : picType === 0 ? 5 : 1;
              if (priority > result.coverPriority || !result.coverBytes) {
                result.coverBytes = frameData.subarray(imgStart);
                result.coverMime = finalMime;
                result.coverPriority = priority;
              }
            }
          }
        }
        return result;
      }

      function parseId3v1(bytes) {
        const res = { title: '', artist: '', album: '', year: '' };
        if (bytes.length < 128) return res;
        const tail = bytes.subarray(bytes.length - 128);
        if (tail[0] !== 0x54 || tail[1] !== 0x41 || tail[2] !== 0x47) return res;
        res.title = decodeTagBytes(tail.subarray(3, 33), 0);
        res.artist = decodeTagBytes(tail.subarray(33, 63), 0);
        res.album = decodeTagBytes(tail.subarray(63, 93), 0);
        res.year = extractFourDigitYear(decodeTagBytes(tail.subarray(93, 97), 0));
        return res;
      }

      function parseFlacPictureBlock(blockBytes) {
        if (blockBytes.length < 32) return null;
        const dv = new DataView(blockBytes.buffer, blockBytes.byteOffset, blockBytes.byteLength);
        const picType = dv.getUint32(0, false);
        const mimeLen = dv.getUint32(4, false);
        if (8 + mimeLen + 24 > blockBytes.length) return null;
        const mime = decodeTagBytes(blockBytes.subarray(8, 8 + mimeLen), 0) || 'image/jpeg';
        const descLen = dv.getUint32(8 + mimeLen, false);
        const dataLenOffset = 12 + mimeLen + descLen + 16;
        if (dataLenOffset + 4 > blockBytes.length) return null;
        const imgLen = dv.getUint32(dataLenOffset, false);
        const imgStart = dataLenOffset + 4;
        if (imgStart + imgLen > blockBytes.length) return null;
        return {
          bytes: blockBytes.subarray(imgStart, imgStart + imgLen),
          mime,
          priority: picType === 3 ? 10 : 1
        };
      }

      function parseFlac(bytes) {
        const result = { title: '', artist: '', album: '', year: '', lrc: '', coverBytes: null, coverMime: 'image/jpeg', coverPriority: -1, audioSpec: null };
        if (bytes.length < 8) return result;
        if (bytes[0] !== 0x66 || bytes[1] !== 0x4c || bytes[2] !== 0x61 || bytes[3] !== 0x43) return result;

        let pos = 4;
        while (pos + 4 <= bytes.length) {
          const header = bytes[pos];
          const isLast = (header & 0x80) !== 0;
          const blockType = header & 0x7f;
          const blockLen = (bytes[pos + 1] << 16) + (bytes[pos + 2] << 8) + bytes[pos + 3];
          pos += 4;
          if (pos + blockLen > bytes.length) break;

          const block = bytes.subarray(pos, pos + blockLen);
          pos += blockLen;

          if (blockType === 0 && block.length >= 18) {
            // FLAC STREAMINFO: sampleRate (20 bits), channels (3 bits + 1), bitDepth (5 bits + 1)
            const sr = (block[10] << 12) | (block[11] << 4) | ((block[12] & 0xf0) >> 4);
            const ch = ((block[12] & 0x0e) >> 1) + 1;
            const bps = (((block[12] & 0x01) << 4) | ((block[13] & 0xf0) >> 4)) + 1;
            if (sr > 0) {
              result.audioSpec = { codec: 'FLAC', sampleRate: sr, bitDepth: bps, channels: ch };
            }
          } else if (blockType === 4 && block.length >= 8) {
            const dv = new DataView(block.buffer, block.byteOffset, block.byteLength);
            const vendorLen = dv.getUint32(0, true);
            let cPos = 4 + vendorLen;
            if (cPos + 4 <= block.length) {
              const count = dv.getUint32(cPos, true);
              cPos += 4;
              for (let i = 0; i < count && cPos + 4 <= block.length; i++) {
                const len = dv.getUint32(cPos, true);
                cPos += 4;
                if (cPos + len > block.length) break;
                const entry = decodeTagBytes(block.subarray(cPos, cPos + len), 3);
                cPos += len;
                const eqIdx = entry.indexOf('=');
                if (eqIdx > 0) {
                  const key = entry.slice(0, eqIdx).toUpperCase();
                  const val = entry.slice(eqIdx + 1).trim();
                  if (key === 'TITLE') result.title = val || result.title;
                  else if (key === 'ARTIST') result.artist = val || result.artist;
                  else if (key === 'ALBUM') result.album = val || result.album;
                  else if (key === 'DATE' || key === 'YEAR' || key === 'ORIGINALDATE') {
                    const yr = extractFourDigitYear(val);
                    if (yr) result.year = yr;
                  }
                  else if (key === 'LYRICS' || key === 'UNSYNCEDLYRICS' || key === 'SYNCEDLYRICS' || key === 'LRC') {
                    if (val.length > result.lrc.length) result.lrc = val;
                  } else if (key === 'METADATA_BLOCK_PICTURE') {
                    try {
                      const bin = atob(val);
                      const picArr = new Uint8Array(bin.length);
                      for (let k = 0; k < bin.length; k++) picArr[k] = bin.charCodeAt(k);
                      const parsedPic = parseFlacPictureBlock(picArr);
                      if (parsedPic && parsedPic.priority > result.coverPriority) {
                        result.coverBytes = parsedPic.bytes;
                        result.coverMime = parsedPic.mime;
                        result.coverPriority = parsedPic.priority;
                      }
                    } catch {}
                  }
                }
              }
            }
          } else if (blockType === 6) {
            const parsedPic = parseFlacPictureBlock(block);
            if (parsedPic && parsedPic.priority > result.coverPriority) {
              result.coverBytes = parsedPic.bytes;
              result.coverMime = parsedPic.mime;
              result.coverPriority = parsedPic.priority;
            }
          }
          if (isLast) break;
        }
        return result;
      }

      function parseMp4Atoms(bytes, start, end, result) {
        const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        let pos = start;
        const containers = new Set(['moov', 'udta', 'meta', 'ilst']);
        while (pos + 8 <= end) {
          let size = dv.getUint32(pos, false);
          const type = String.fromCharCode(bytes[pos + 4], bytes[pos + 5], bytes[pos + 6], bytes[pos + 7]);
          let headerSize = 8;
          if (size === 1 && pos + 16 <= end) {
            size = Number(dv.getBigUint64(pos + 8, false));
            headerSize = 16;
          }
          if (size < headerSize || pos + size > end) break;

          const bodyStart = pos + headerSize + (type === 'meta' ? 4 : 0);
          const bodyEnd = pos + size;

          if (containers.has(type)) {
            parseMp4Atoms(bytes, bodyStart, bodyEnd, result);
          } else if (type === '\xa9nam' || type === '\xa9ART' || type === '\xa9alb' || type === '\xa9day' || type === '\xa9lyr' || type === 'covr') {
            let inner = bodyStart;
            while (inner + 16 <= bodyEnd) {
              const dSize = dv.getUint32(inner, false);
              const dType = String.fromCharCode(bytes[inner + 4], bytes[inner + 5], bytes[inner + 6], bytes[inner + 7]);
              if (dSize < 16 || inner + dSize > bodyEnd) break;
              if (dType === 'data') {
                const payload = bytes.subarray(inner + 16, inner + dSize);
                if (type === 'covr') {
                  const detected = detectImageMimeAndOffset(payload, 0);
                  result.coverBytes = detected ? payload.subarray(detected.offset) : payload;
                  result.coverMime = detected ? detected.mime : 'image/jpeg';
                } else {
                  const txt = decodeTagBytes(payload, 3);
                  if (type === '\xa9nam') result.title = txt || result.title;
                  else if (type === '\xa9ART') result.artist = txt || result.artist;
                  else if (type === '\xa9alb') result.album = txt || result.album;
                  else if (type === '\xa9day') {
                    const yr = extractFourDigitYear(txt);
                    if (yr) result.year = yr;
                  }
                  else if (type === '\xa9lyr' && txt.length > result.lrc.length) result.lrc = txt;
                }
              }
              inner += dSize;
            }
          }
          pos += size;
        }
      }

      async function extractEmbeddedMetadata(arrayBuffer, fallbackFileName = '') {
        const bytes = new Uint8Array(arrayBuffer);
        const cleanName = fallbackFileName.replace(/\.[^/.]+$/, '').trim() || '未知曲目';
        let parsed = { title: '', artist: '', album: '', year: '', lrc: '', coverBytes: null, coverMime: 'image/jpeg' };

        if (bytes.length >= 10 && bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) {
          parsed = parseId3v2(bytes);
        } else if (bytes.length >= 4 && bytes[0] === 0x66 && bytes[1] === 0x4c && bytes[2] === 0x61 && bytes[3] === 0x43) {
          parsed = parseFlac(bytes);
        } else if (bytes.length >= 12 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) {
          parseMp4Atoms(bytes, 0, Math.min(bytes.length, 24 * 1024 * 1024), parsed);
        }

        if (!parsed.title || !parsed.artist || !parsed.album || !parsed.year) {
          const v1 = parseId3v1(bytes);
          if (!parsed.title && v1.title) parsed.title = v1.title;
          if (!parsed.artist && v1.artist) parsed.artist = v1.artist;
          if (!parsed.album && v1.album) parsed.album = v1.album;
          if (!parsed.year && v1.year) parsed.year = v1.year;
        }

        let finalTitle = parsed.title;
        let finalArtist = parsed.artist;
        if (!finalTitle) {
          const dashIdx = cleanName.indexOf(' - ');
          if (dashIdx > 0) {
            finalArtist = finalArtist || cleanName.slice(0, dashIdx).trim();
            finalTitle = cleanName.slice(dashIdx + 3).trim();
          } else {
            finalTitle = cleanName;
          }
        }

        const coverDataUrl = parsed.coverBytes
          ? await bytesToNormalizedCoverDataUrl(parsed.coverBytes, parsed.coverMime)
          : '';

        return {
          title: finalTitle || cleanName,
          artist: finalArtist || '未知歌手',
          album: parsed.album || '未知专辑',
          year: parsed.year || '',
          lrc: parsed.lrc || '',
          cover: coverDataUrl,
          audioSpec: parsed.audioSpec || null
        };
      }

      async function readMetadataFromFile(file) {
        const probeSize = Math.min(file.size, 256 * 1024);
        let headBuf = await file.slice(0, probeSize).arrayBuffer();
        const probeBytes = new Uint8Array(headBuf);
        let neededSize = probeSize;
        if (probeBytes.length >= 10 && probeBytes[0] === 0x49 && probeBytes[1] === 0x44 && probeBytes[2] === 0x33) {
          const tagSize =
            ((probeBytes[6] & 0x7f) << 21) |
            ((probeBytes[7] & 0x7f) << 14) |
            ((probeBytes[8] & 0x7f) << 7) |
            (probeBytes[9] & 0x7f);
          neededSize = Math.min(file.size, Math.max(probeSize, 10 + tagSize + 1024), 3 * 1024 * 1024);
        } else if (probeBytes.length >= 4 && probeBytes[0] === 0x66 && probeBytes[1] === 0x4c && probeBytes[2] === 0x61 && probeBytes[3] === 0x43) {
          neededSize = Math.min(file.size, 2 * 1024 * 1024);
        } else if (probeBytes.length >= 12 && probeBytes[4] === 0x66 && probeBytes[5] === 0x74 && probeBytes[6] === 0x79 && probeBytes[7] === 0x70) {
          neededSize = Math.min(file.size, 2 * 1024 * 1024);
        }
        if (neededSize > probeSize) {
          headBuf = await file.slice(0, neededSize).arrayBuffer();
        }
        const meta = await extractEmbeddedMetadata(headBuf, file.name);
        // For a cold import without a file handle, also require the previous size and mtime.
        if (globalThis.crypto?.subtle) {
          try {
            const digest = await crypto.subtle.digest('SHA-256', headBuf);
            meta.importProbe = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
          } catch {}
        }
        headBuf = null;
        if ((!meta.title || meta.artist === '未知歌手' || meta.album === '未知专辑') && file.size > 128) {
          try {
            const tailBuf = await file.slice(file.size - 128).arrayBuffer();
            const v1 = parseId3v1(new Uint8Array(tailBuf));
            if ((!meta.title || meta.title === file.name.replace(/\.[^/.]+$/, '').trim()) && v1.title) meta.title = v1.title;
            if (meta.artist === '未知歌手' && v1.artist) meta.artist = v1.artist;
            if (meta.album === '未知专辑' && v1.album) meta.album = v1.album;
          } catch {}
        }
        return meta;
      }

      function isCapacitorNative() {
        return Boolean(
          window.Capacitor &&
          typeof window.Capacitor.isNativePlatform === 'function' &&
          window.Capacitor.isNativePlatform() &&
          window.Capacitor.Plugins &&
          window.Capacitor.Plugins.Filesystem
        );
      }

      function hasIosFolderBridge() {
        return Boolean(window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.fengFolder);
      }

      function hasAndroidFolderBridge() {
        return Boolean(window.FengAndroidBridge && typeof window.FengAndroidBridge.postFolderMessage === 'function');
      }

      function postFolderMessage(obj) {
        if (hasIosFolderBridge()) {
          window.webkit.messageHandlers.fengFolder.postMessage(obj);
          return true;
        }
        if (hasAndroidFolderBridge()) {
          try {
            window.FengAndroidBridge.postFolderMessage(JSON.stringify(obj));
            return true;
          } catch {
            return false;
          }
        }
        return false;
      }

      function hasNativeFolderPicker() {
        return Boolean(hasIosFolderBridge() || hasAndroidFolderBridge());
      }

      function hasNativeDockBridge() {
        return Boolean(window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.fengDock);
      }

      if (hasNativeDockBridge() || hasIosFolderBridge()) {
        document.documentElement.classList.add('is-native-ios');
      } else if (hasAndroidFolderBridge()) {
        document.documentElement.classList.add('is-native-android');
        if (document.body) document.body.classList.add('is-native-android');
      }

      function enforceNativeBridgeVisibility() {
        if (hasNativeDockBridge() || hasIosFolderBridge()) {
          document.documentElement.classList.add('is-native-ios');
        } else if (hasAndroidFolderBridge()) {
          document.documentElement.classList.add('is-native-android');
          if (document.body) document.body.classList.add('is-native-android');
        }
        if (hasNativeDockBridge()) {
          const webDock = $('bottom-tab-dock');
          if (webDock) webDock.classList.add('hidden');
        }
      }
      enforceNativeBridgeVisibility();
      setTimeout(enforceNativeBridgeVisibility, 150);
      setTimeout(enforceNativeBridgeVisibility, 600);

      async function resolveNativeRawFileUri(nativePath, customUri = '') {
        if (customUri) return customUri;
        if (!isCapacitorNative() || !nativePath) return '';
        try {
          const Filesystem = window.Capacitor.Plugins.Filesystem;
          const uriRes = await Filesystem.getUri({ path: nativePath, directory: 'DOCUMENTS' });
          return (uriRes && uriRes.uri) || '';
        } catch {}
        return '';
      }

      async function resolveNativeDocUrl(nativePath, customUri = '') {
        const rawUri = await resolveNativeRawFileUri(nativePath, customUri);
        return rawUri ? window.Capacitor.convertFileSrc(rawUri) : '';
      }

      function hashNativeKey(str) {
        let h1 = 0x811c9dc5;
        for (let i = 0; i < str.length; i++) {
          h1 ^= str.charCodeAt(i);
          h1 = Math.imul(h1, 0x01000193);
        }
        return (h1 >>> 0).toString(36);
      }

      function normTrackKey(str) {
        return String(str || '').trim().toLowerCase().replace(/\s+/g, ' ');
      }

      const TRACK_VARIANT_RE = /\b(live|remix|dj|inst|instrumental|karaoke|acoustic|unplugged|cover|duet|demo|piano|slowed)\b|现场|演唱会|伴奏|纯音乐|翻唱|合唱/i;

      function extractTrackVariantTag(title = '', album = '') {
        const m1 = String(title || '').match(TRACK_VARIANT_RE);
        if (m1) return m1[0].toLowerCase();
        const m2 = String(album || '').match(TRACK_VARIANT_RE);
        return m2 ? m2[0].toLowerCase() : '';
      }

      function getTrackIdentityPath(obj) {
        if (!obj) return '';
        return String(obj.relKey || obj.nativePath || obj.nativeUri || '').trim();
      }

      function tracksHaveDistinctPaths(incoming, existing) {
        if (!incoming || !existing) return false;
        const ua = String(incoming.nativeUri || '').trim();
        const ub = String(existing.nativeUri || '').trim();
        if (ua && ub) return ua !== ub;
        const npa = String(incoming.nativePath || '').trim();
        const npb = String(existing.nativePath || '').trim();
        if (npa && npb) return npa !== npb;
        const rka = String(incoming.relKey || '').trim();
        const rkb = String(existing.relKey || '').trim();
        if (rka && rkb) return rka !== rkb;
        const pa = getTrackIdentityPath(incoming);
        const pb = getTrackIdentityPath(existing);
        return Boolean(pa && pb && pa !== pb);
      }

      function createTrackLookupIndex(tracks = state.tracks) {
        const byRelKey = new Map();
        const byNativeUri = new Map();
        const byNativePath = new Map();
        const byBaseFileName = new Map();
        const byMetaKey = new Map();

        const pushList = (map, key, trk) => {
          if (!key) return;
          let arr = map.get(key);
          if (!arr) {
            arr = [];
            map.set(key, arr);
          }
          if (!arr.includes(trk)) arr.push(trk);
        };

        const add = (t) => {
          if (!t || t.isRemote) return;
          if (t.relKey) pushList(byRelKey, t.relKey, t);
          if (t.nativeUri) byNativeUri.set(t.nativeUri, t);
          if (t.isNativeDoc && t.nativePath) byNativePath.set(t.nativePath, t);
          if (t.fileName) {
            const base = String(t.fileName).split('/').pop().toLowerCase();
            if (base) pushList(byBaseFileName, base, t);
          }
          const disp = getTrackDisplay(t);
          const nt = normTrackKey(disp.title);
          const na = normTrackKey(disp.artist);
          if (nt && nt !== '未知曲目' && na && na !== '未知歌手') {
            pushList(byMetaKey, `${nt}\u0000${na}`, t);
          }
        };

        for (const t of (tracks || [])) add(t);
        return { byRelKey, byNativeUri, byNativePath, byBaseFileName, byMetaKey, add };
      }

      function findDuplicateTrack({ nativePath = '', nativeUri = '', relKey = '', fileName = '', fileSize = 0, lastModified = 0, title = '', artist = '', album = '', index = null, checkVariant = false, strictAmbiguity = false, exactPathOnly = false }) {
        const incoming = { nativePath, nativeUri, relKey };
        const baseFileName = fileName ? String(fileName).split('/').pop().toLowerCase() : '';
        const incSize = Number(fileSize || 0);
        const incMtime = Number(lastModified || 0);
        const nTitle = normTrackKey(title);
        const nArtist = normTrackKey(artist);
        const nAlbum = normTrackKey(album);
        const hasTitle = Boolean(nTitle && nTitle !== '未知曲目');
        const hasArtist = Boolean(nArtist && nArtist !== '未知歌手');
        const canCompareMeta = Boolean(hasTitle && hasArtist);
        const incomingVariant = checkVariant ? extractTrackVariantTag(title, album) : '';
        const incomingHasPath = Boolean(getTrackIdentityPath(incoming));

        const hasConflictingAttributes = (t) => {
          if (!t || t.isRemote) return true;
          if (tracksHaveDistinctPaths(incoming, t)) return true;
          const exSize = Number(t.fileSize || 0);
          if (incSize > 0 && exSize > 0 && incSize !== exSize) return true;
          if (hasTitle || hasArtist || checkVariant) {
            const disp = getTrackDisplay(t);
            const dt = normTrackKey(disp.title);
            const da = normTrackKey(disp.artist);
            if (hasTitle && dt && dt !== '未知曲目' && dt !== nTitle) return true;
            if (hasArtist && da && da !== '未知歌手' && da !== nArtist) return true;
            if (checkVariant && extractTrackVariantTag(disp.title, disp.album) !== incomingVariant) return true;
          }
          return false;
        };

        const pickBestCandidate = (cands, allowFileNameFallback = false) => {
          if (!cands || !cands.length) return undefined;
          const valid = [];
          for (const t of cands) {
            if (!t || t.isRemote) continue;
            if (hasConflictingAttributes(t)) continue;
            if (allowFileNameFallback && !incomingHasPath && !canCompareMeta) {
              const exSize = Number(t.fileSize || 0);
              const sizeMatches = incSize > 0 && exSize > 0 && incSize === exSize;
              const mtimeMatches = incMtime > 0 && Number(t.lastModified || 0) > 0 && Number(t.lastModified) === incMtime;
              const exHasPath = Boolean(getTrackIdentityPath(t));
              // Without path or metadata, refuse bare filename collision unless file size matches (or neither side has size/path and it's a legacy manifest)
              if (!sizeMatches && !(mtimeMatches && !exHasPath) && (incSize > 0 || exSize > 0 || exHasPath)) {
                continue;
              }
            } else if (allowFileNameFallback && incomingHasPath && !getTrackIdentityPath(t) && !canCompareMeta) {
              // Legacy track missing path vs new file WITH path: only match when fileSize agrees (avoid binding B/01.mp3 onto legacy A/01.mp3)
              const exSize = Number(t.fileSize || 0);
              if (incSize > 0 && exSize > 0 && incSize !== exSize) continue;
              if (!(incSize > 0 && exSize > 0 && incSize === exSize)) continue;
            }
            valid.push(t);
          }
          if (!valid.length) return undefined;
          if (valid.length === 1) return valid[0];
          if (nAlbum && nAlbum !== '未知专辑') {
            const albMatches = valid.filter((t) => normTrackKey(getTrackDisplay(t).album) === nAlbum);
            if (albMatches.length === 1) return albMatches[0];
          }
          if (baseFileName) {
            const fnMatches = valid.filter((t) => t.fileName && String(t.fileName).split('/').pop().toLowerCase() === baseFileName);
            if (fnMatches.length === 1) return fnMatches[0];
          }
          if (incSize > 0) {
            const szMatches = valid.filter((t) => Number(t.fileSize || 0) === incSize);
            if (szMatches.length === 1) return szMatches[0];
          }
          return strictAmbiguity ? undefined : valid[0];
        };

        if (index) {
          // 1. Exact path / URI identity matches first (always verify no URI/path conflict!)
          if (nativeUri && index.byNativeUri.has(nativeUri)) {
            const hit = index.byNativeUri.get(nativeUri);
            if (!tracksHaveDistinctPaths(incoming, hit)) return hit;
          }
          if (nativePath && index.byNativePath.has(nativePath)) {
            const hit = index.byNativePath.get(nativePath);
            if (!tracksHaveDistinctPaths(incoming, hit)) return hit;
          }
          if (relKey && index.byRelKey.has(relKey)) {
            const cands = index.byRelKey.get(relKey) || [];
            for (const t of cands) {
              if (!tracksHaveDistinctPaths(incoming, t)) return t;
            }
          }
          if (exactPathOnly) return undefined;
          // 2. Metadata match (title + artist + variant) BEFORE bare filename so two "01.mp3" files pick the right song!
          if (canCompareMeta) {
            const metaHit = pickBestCandidate(index.byMetaKey.get(`${nTitle}\u0000${nArtist}`) || [], false);
            if (metaHit) return metaHit;
          }
          // 3. Base filename fallback (guarded by path distinctness + file size + metadata conflict checks)
          if (baseFileName) {
            const fnHit = pickBestCandidate(index.byBaseFileName.get(baseFileName) || [], true);
            if (fnHit) return fnHit;
          }
          return undefined;
        }

        // Non-indexed fallback path
        for (const t of state.tracks) {
          if (t.isRemote) continue;
          if (nativeUri && t.nativeUri && t.nativeUri === nativeUri && !tracksHaveDistinctPaths(incoming, t)) return t;
          if (nativePath && t.isNativeDoc && t.nativePath === nativePath && !tracksHaveDistinctPaths(incoming, t)) return t;
          if (relKey && t.relKey && t.relKey === relKey && !tracksHaveDistinctPaths(incoming, t)) return t;
        }
        if (exactPathOnly) return undefined;

        if (canCompareMeta) {
          const metaCands = state.tracks.filter((t) => {
            if (!t || t.isRemote) return false;
            const disp = getTrackDisplay(t);
            return normTrackKey(disp.title) === nTitle && normTrackKey(disp.artist) === nArtist;
          });
          const metaHit = pickBestCandidate(metaCands, false);
          if (metaHit) return metaHit;
        }

        if (baseFileName) {
          const fnCands = state.tracks.filter((t) => t && !t.isRemote && t.fileName && String(t.fileName).split('/').pop().toLowerCase() === baseFileName);
          const fnHit = pickBestCandidate(fnCands, true);
          if (fnHit) return fnHit;
        }
        return undefined;
      }

      async function reconcilePendingBackupManifest(importedTracks = []) {
        const pending = state.pendingBackupManifest;
        if (!pending || typeof pending !== 'object') return 0;
        const pendingIds = Object.keys(pending);
        if (!pendingIds.length || !Array.isArray(importedTracks) || !importedTracks.length) return 0;

        const existingIds = new Set(state.tracks.map((t) => t.id));
        const importIdx = createTrackLookupIndex(importedTracks);
        const remap = new Map();
        const resolvedPendingKeys = [];

        for (const oldId of pendingIds) {
          if (existingIds.has(oldId)) {
            resolvedPendingKeys.push(oldId);
            continue;
          }
          const info = pending[oldId];
          if (!info || typeof info !== 'object') {
            resolvedPendingKeys.push(oldId);
            continue;
          }
          const match = findDuplicateTrack({
            fileName: info.fileName || '',
            title: info.title || '',
            artist: info.artist || '',
            album: info.album || '',
            index: importIdx,
            checkVariant: true,
            strictAmbiguity: true
          });
          if (match) {
            remap.set(oldId, match.id);
            resolvedPendingKeys.push(oldId);
          }
        }
        if (!remap.size) {
          if (resolvedPendingKeys.length) {
            const prevPending = { ...pending };
            for (const k of resolvedPendingKeys) delete pending[k];
            const ok = await saveAppState(true);
            if (!ok) state.pendingBackupManifest = prevPending;
          }
          return 0;
        }

        // Snapshot prior state so failed IndexedDB persistence rolls back cleanly and allows retry on next import
        const cloneVal = (v) => {
          try { return typeof structuredClone === 'function' ? structuredClone(v) : JSON.parse(JSON.stringify(v)); }
          catch { return v; }
        };
        const rollbackSnap = {
          playlists: cloneVal(state.playlists),
          favoriteTrackIds: cloneVal(state.favoriteTrackIds),
          customTrackOrder: cloneVal(state.customTrackOrder),
          stats: cloneVal(state.stats),
          lyricOffsets: cloneVal(state.lyricOffsets),
          customMeta: cloneVal(state.customMeta),
          customLyrics: cloneVal(state.customLyrics),
          lyricNotes: cloneVal(state.lyricNotes),
          trackLoudness: cloneVal(state.trackLoudness),
          pendingBackupManifest: cloneVal(state.pendingBackupManifest)
        };

        const mapId = (id) => remap.get(id) || id;
        const mapIdListUnique = (arr) => Array.isArray(arr) ? [...new Set(arr.map(mapId))] : arr;
        const remapObjKeys = (obj, mergeNum = false) => {
          if (!obj || typeof obj !== 'object') return obj;
          for (const [oldId, newId] of remap.entries()) {
            if (!Object.prototype.hasOwnProperty.call(obj, oldId)) continue;
            if (mergeNum) {
              obj[newId] = Math.max(Number(obj[newId] || 0), Number(obj[oldId] || 0));
            } else if (!Object.prototype.hasOwnProperty.call(obj, newId)) {
              obj[newId] = obj[oldId];
            }
            delete obj[oldId];
          }
          return obj;
        };

        for (const pl of (state.playlists || [])) {
          if (!pl) continue;
          if (Array.isArray(pl.trackIds)) pl.trackIds = mapIdListUnique(pl.trackIds);
          if (Array.isArray(pl.customOrder)) pl.customOrder = mapIdListUnique(pl.customOrder);
        }
        if (Array.isArray(state.favoriteTrackIds)) state.favoriteTrackIds = mapIdListUnique(state.favoriteTrackIds);
        if (Array.isArray(state.customTrackOrder)) state.customTrackOrder = mapIdListUnique(state.customTrackOrder);
        if (state.stats && typeof state.stats === 'object') {
          if (state.stats.trackPlays) remapObjKeys(state.stats.trackPlays, true);
          if (Array.isArray(state.stats.recentPlays)) {
            state.stats.recentPlays = state.stats.recentPlays.map((x) => (x && remap.has(x.trackId) ? { ...x, trackId: mapId(x.trackId) } : x));
          }
          if (Array.isArray(state.stats.playHistory)) {
            state.stats.playHistory = state.stats.playHistory.map((x) => (x && remap.has(x.trackId) ? { ...x, trackId: mapId(x.trackId) } : x));
          }
        }
        remapObjKeys(state.lyricOffsets, false);
        remapObjKeys(state.customMeta, false);
        remapObjKeys(state.customLyrics, false);
        remapObjKeys(state.lyricNotes, false);
        remapObjKeys(state.trackLoudness, false);
        for (const k of resolvedPendingKeys) delete state.pendingBackupManifest[k];

        let persisted = false;
        try {
          persisted = await saveAppState(true);
        } catch {
          persisted = false;
        }
        if (!persisted) {
          Object.assign(state, rollbackSnap);
          showToast('备份曲目关联保存失败，已保留待关联记录（下次导入可自动重试）');
          return 0;
        }

        if (typeof renderPlaylists === 'function') renderPlaylists();
        if (typeof renderStats === 'function' && state.activeView === 'stats') renderStats();
        return remap.size;
      }

      window.__fengBoundFolders = (payload) => {
        const container = $('bound-folders-container');
        if (!container) return;
        const folders = Array.isArray(payload?.folders) ? payload.folders : [];
        if (!folders.length) {
          container.classList.add('hidden');
          container.innerHTML = '';
          return;
        }
        container.classList.remove('hidden');
        container.innerHTML = folders
          .map(
            (f) => `
            <div class="rounded-2xl bg-white/8 border border-white/12 px-3.5 py-2.5 flex items-center justify-between gap-2">
              <div class="min-w-0 flex-1">
                <div class="text-xs font-semibold text-white truncate">📁 ${escapeHtml(f.name || '已关联文件夹')}</div>
                <div class="text-[10px] ${f.active ? 'text-emerald-300' : 'text-amber-300'} mt-0.5">${f.active ? '已持久化书签 · 重启自动同步' : '授权已过期，请重新选取'}</div>
              </div>
              <div class="flex items-center gap-1.5 shrink-0">
                <button data-rescan-bm="1" class="px-2.5 py-1 rounded-lg bg-sky-500/20 text-[11px] font-medium text-sky-200">重扫</button>
                <button data-remove-bm="${escapeHtml(f.key)}" class="px-2 py-1 rounded-lg bg-rose-500/15 text-[11px] text-rose-300">移除</button>
              </div>
            </div>`
          )
          .join('');

        container.querySelectorAll('[data-rescan-bm]').forEach((btn) => {
          on(btn, 'click', () => {
            if (hasNativeFolderPicker()) {
              postFolderMessage({ action: 'rescanBookmarks', silent: false });
            }
          });
        });
        container.querySelectorAll('[data-remove-bm]').forEach((btn) => {
          on(btn, 'click', () => {
            if (hasNativeFolderPicker()) {
              postFolderMessage({ action: 'removeBookmark', key: btn.dataset.removeBm });
              showToast('已移除该文件夹关联');
            }
          });
        });
      };

      window.__fengExportResult = (ok) => {
        showToast(ok ? '备份已保存到所选位置' : '已取消保存备份');
      };

      window.__fengFolderScanning = (payload) => {
        const folderName = typeof payload === 'string' ? payload : (payload?.folderName || '所选文件夹');
        showToast(`正在读取「${folderName}」并保存访问书签...`);
      };

      window.__fengPatchTrackCovers = async (payload) => {
        const items = Array.isArray(payload?.items) ? payload.items : [];
        if (!items.length) return;
        const byRelKey = new Map();
        const byNativeUri = new Map();
        for (const t of state.tracks) {
          if (t.relKey) byRelKey.set(t.relKey, t);
          if (t.nativeUri) byNativeUri.set(t.nativeUri, t);
        }
        let changed = false;
        for (const item of items) {
          const trk = (item.relKey && byRelKey.get(item.relKey)) || (item.uri && byNativeUri.get(item.uri));
          if (!trk) continue;
          let dirty = false;
          const baseFallback = (trk.fileName || '').replace(/\.[^/.]+$/, '').trim();
          const nextTitle = (item.title || '').trim();
          const nextArtist = (item.artist || '').trim();
          const nextAlbum = (item.album || '').trim();
          if (nextTitle && (!trk.title || trk.title === '未知曲目' || trk.title === baseFallback)) {
            trk.title = nextTitle;
            dirty = true;
          }
          if (nextArtist && (!trk.artist || trk.artist === '未知歌手')) {
            trk.artist = nextArtist;
            dirty = true;
          }
          if (nextAlbum && (!trk.album || trk.album === '未知专辑')) {
            trk.album = nextAlbum;
            dirty = true;
          }
          const nextYear = extractFourDigitYear(item.year);
          if (nextYear && !trk.year) {
            trk.year = nextYear;
            dirty = true;
          }
          if (item.cover && trk.cover !== item.cover) {
            trk.cover = item.cover;
            trk.hasEmbeddedCover = true;
            dirty = true;
          }
          const nextLrc = (item.lrc || '').trim();
          if (nextLrc && (!trk.lrc || trk.lrc.trim().length < nextLrc.length)) {
            trk.lrc = nextLrc;
            dirty = true;
          }
          if (dirty) {
            await dbPut('tracks', toStorableTrackRecord(trk));
            changed = true;
            if (trk.id === state.currentTrackId) {
              const disp = getTrackDisplay(trk);
              $('mini-title').textContent = disp.title;
              $('mini-artist').textContent = `${disp.artist} · ${disp.album}`;
              $('np-title').textContent = disp.title;
              $('np-artist').textContent = `${disp.artist} · ${disp.album}`;
              $('mini-cover').src = disp.cover;
              $('np-cover-img-rounded').src = disp.cover;
              $('np-cover-img-vinyl').src = disp.cover;
              $('np-cover-img-disc').src = disp.cover;
              syncAmbientCoverGlow(disp.cover);
              updateAuroraColorsFromCover(disp.cover);
              if (nextLrc) {
                state.parsedLyrics = parseLrcText(disp.lrc, disp.tlyric, disp.romalrc, disp.ylrc);
                renderLyricsList();
              }
            }
          }
        }
        if (changed) {
          renderLibrary();
          if (state.libTab === 'albums') renderAlbums();
          if (state.libTab === 'artists') renderArtists();
        }
      };

      window.__fengImportedNativeFiles = async (payload) => {
        const count = Number(payload?.count || 0);
        const skippedOgg = Number(payload?.skippedOgg || 0);
        if (skippedOgg > 0 && count === 0) {
          showToast(`已跳过 ${skippedOgg} 个 .ogg 文件（iOS 不原生支持 OGG）`);
          return;
        }
        if (count > 0) {
          showToast(`已永久导入 ${count} 个文件到 FENG MUSIC，正在解析曲库...`);
          await scanNativeDocumentsFolder(true);
        } else if (payload?.error) {
          showToast(`导入失败：${payload.error}`);
        }
      };

      window.__fengPickedFolderFiles = async (payload) => {
        if (!payload || payload.cancelled) return;
        const silent = Boolean(payload.silent);
        const folderName = payload.folderName || '所选文件夹';
        const files = Array.isArray(payload.files) ? payload.files : [];
        if (!files.length) {
          if (!silent) {
            const errSuffix = payload.error ? `（${payload.error}）` : '';
            showToast(`「${folderName}」内未发现音频文件${errSuffix}`);
          }
          return;
        }
        let addedCount = 0;
        let updatedUriCount = 0;
        let skippedCount = 0;
        const trackIdx = createTrackLookupIndex(state.tracks);
        const relinkCandidates = [];

        for (const item of files) {
          const fileName = item.name || '未知曲目';
          const fileUri = item.uri || '';
          const relKey = item.relKey || `${folderName}/${fileName}`;
          const fileSize = Number(item.size || 0);
          const externalLrc = item.lrc || '';
          const nativeTitle = (item.title || '').trim();
          const nativeArtist = (item.artist || '').trim();
          const nativeAlbum = (item.album || '').trim();
          const nativeYear = extractFourDigitYear(item.year);
          const nativeCover = (item.cover || '').trim();
          if (!fileUri) continue;

          const fallbackTitle = fileName.replace(/\.[^/.]+$/, '').trim() || '未知曲目';
          let resolvedTitle = nativeTitle;
          let resolvedArtist = nativeArtist;
          if (!resolvedTitle) {
            const dashIdx = fallbackTitle.indexOf(' - ');
            if (dashIdx > 0) {
              resolvedArtist = resolvedArtist || fallbackTitle.slice(0, dashIdx).trim();
              resolvedTitle = fallbackTitle.slice(dashIdx + 3).trim();
            } else {
              resolvedTitle = fallbackTitle;
            }
          }
          resolvedArtist = resolvedArtist || '未知歌手';
          const resolvedAlbum = nativeAlbum || '未知专辑';

          let existing = findDuplicateTrack({
            relKey,
            nativeUri: fileUri,
            fileName,
            fileSize,
            title: resolvedTitle,
            artist: resolvedArtist,
            album: resolvedAlbum,
            index: trackIdx
          });

          if (existing) {
            let dirty = false;
            if (existing.nativeUri !== fileUri || existing.relKey !== relKey) {
              existing.nativeUri = fileUri;
              existing.relKey = relKey;
              existing.isNativeDoc = true;
              trackIdx.add(existing);
              dirty = true;
              updatedUriCount++;
            }
            if (fileSize > 0 && !existing.fileSize) {
              existing.fileSize = fileSize;
              dirty = true;
            }
            if (nativeTitle && (!existing.title || existing.title === fallbackTitle || existing.title === '未知曲目')) {
              existing.title = nativeTitle;
              dirty = true;
            }
            if (nativeArtist && (!existing.artist || existing.artist === '未知歌手')) {
              existing.artist = nativeArtist;
              dirty = true;
            }
            if (nativeAlbum && (!existing.album || existing.album === '未知专辑')) {
              existing.album = nativeAlbum;
              dirty = true;
            }
            if (nativeCover && !existing.hasEmbeddedCover) {
              existing.cover = nativeCover;
              existing.hasEmbeddedCover = true;
              dirty = true;
            }
            if (externalLrc && !existing.lrc) {
              existing.lrc = externalLrc;
              dirty = true;
            }
            if (dirty) await dbPut('tracks', toStorableTrackRecord(existing));
            relinkCandidates.push(existing);
            skippedCount++;
            continue;
          }

          const uniqueKey = fileUri && relKey ? `${relKey}\0${fileUri}` : (fileUri || relKey);
          const trk = {
            id: `pick_${hashNativeKey(uniqueKey)}_${fileName.length}`,
            isNativeDoc: true,
            relKey,
            nativeUri: fileUri,
            nativePath: '',
            fileName,
            fileSize,
            title: resolvedTitle,
            artist: resolvedArtist,
            album: resolvedAlbum,
            year: nativeYear || '',
            cover: nativeCover || DEFAULT_APP_COVER,
            hasEmbeddedCover: Boolean(nativeCover),
            lrc: externalLrc || '',
            duration: 0,
            addedAt: Date.now()
          };
          state.tracks.unshift(trk);
          trackIdx.add(trk);
          relinkCandidates.push(trk);
          await dbPut('tracks', toStorableTrackRecord(trk));
          addedCount++;
        }

        const relinkedCount = await reconcilePendingBackupManifest(relinkCandidates);
        refreshLibraryQueueIfAppropriate();
        renderLibrary();
        if (!state.currentTrackId && state.queue.length) {
          await loadTrack(state.queue[0], false);
        } else if (!state.currentTrackId && state.tracks.length) {
          await loadTrack(state.tracks[0].id, false);
        }
        setAndroidScanBusy(false);
        if (!silent || addedCount > 0 || relinkedCount > 0) {
          const relinkSuffix = relinkedCount > 0 ? `，已恢复关联 ${relinkedCount} 首备份曲目` : '';
          showToast(
            addedCount > 0
              ? `已从「${folderName}」新增 ${addedCount} 首，跳过 ${skippedCount} 首重复${relinkSuffix}`
              : `「${folderName}」已同步（共 ${files.length} 首，无新增）${relinkSuffix}`
          );
        }
      };

      let isScanningNativeDocs = false;
      async function scanNativeDocumentsFolder(showFeedback = false) {
        if (!isCapacitorNative() || isScanningNativeDocs) return 0;
        isScanningNativeDocs = true;
        try {
          const Filesystem = window.Capacitor.Plugins.Filesystem;
          const rootSubdir = (state.diy.scanSubdir || '').trim().replace(/^\/+|\/+$/g, '');
          const audioExts = /\.(mp3|flac|m4a|wav|ogg|aac)$/i;
          const lrcByDirBase = new Map();
          const lrcByBase = new Map();
          const lrcBaseCount = new Map();
          const audioPaths = [];
          let rootReadOk = false;
          const failedDirs = [];

          const walkDir = async (relDir, depth = 0) => {
            if (depth > 4) {
              // Unvisited deeper subtree must be preserved (never treat skipped depth as deleted!)
              failedDirs.push(relDir);
              return;
            }
            let entries = [];
            try {
              const res = await Filesystem.readdir({ path: relDir, directory: 'DOCUMENTS' });
              if (depth === 0) rootReadOk = true;
              entries = (res && res.files) || [];
            } catch {
              failedDirs.push(relDir);
              return;
            }
            for (const item of entries) {
              const name = typeof item === 'string' ? item : item.name;
              if (!name || name.startsWith('.')) continue;
              const fullPath = relDir ? `${relDir}/${name}` : name;
              if (item && item.type === 'directory') {
                await walkDir(fullPath, depth + 1);
                continue;
              }
              const lower = name.toLowerCase();
              if (lower.endsWith('.lrc')) {
                const base = name.replace(/\.lrc$/i, '').trim().toLowerCase();
                try {
                  const lrcRes = await Filesystem.readFile({ path: fullPath, directory: 'DOCUMENTS', encoding: 'utf8' });
                  if (lrcRes && lrcRes.data) {
                    const dirPrefix = relDir ? relDir.toLowerCase() : '';
                    lrcByDirBase.set(`${dirPrefix}/${base}`, lrcRes.data);
                    lrcBaseCount.set(base, (lrcBaseCount.get(base) || 0) + 1);
                    if (!lrcByBase.has(base)) lrcByBase.set(base, lrcRes.data);
                  }
                } catch {}
              } else if (audioExts.test(lower)) {
                audioPaths.push(fullPath);
              }
            }
          };

          await walkDir(rootSubdir, 0);

          if (!rootReadOk) {
            if (showFeedback) {
              const dirLabel = rootSubdir ? `「${rootSubdir}」` : '根目录';
              showToast(`扫描失败：无法读取${dirLabel}，已保留现有曲库索引`);
            }
            return 0;
          }

          const isWithinRootScope = (p) => {
            if (!rootSubdir) return true;
            return p === rootSubdir || p.startsWith(rootSubdir + '/');
          };
          const isInsideFailedDir = (p) => failedDirs.some((fd) => !fd || p === fd || p.startsWith(fd + '/'));

          const currentPathSet = new Set(audioPaths);
          const removedIds = [];
          for (let i = state.tracks.length - 1; i >= 0; i--) {
            const trk = state.tracks[i];
            if (
              trk.isNativeDoc &&
              !trk.nativeUri &&
              trk.nativePath &&
              isWithinRootScope(trk.nativePath) &&
              !isInsideFailedDir(trk.nativePath) &&
              !currentPathSet.has(trk.nativePath)
            ) {
              state.tracks.splice(i, 1);
              removedIds.push(trk.id);
            }
          }
          if (removedIds.length) {
            await dbDeleteMany('tracks', removedIds);
          }

          const trackIdx = createTrackLookupIndex(state.tracks);
          const newlyAddedTracks = [];
          let addedCount = 0;
          let skippedCount = 0;
          for (const relPath of audioPaths) {
            const lastSlash = relPath.lastIndexOf('/');
            const dirPrefix = lastSlash >= 0 ? relPath.slice(0, lastSlash).toLowerCase() : '';
            const fileName = lastSlash >= 0 ? relPath.slice(lastSlash + 1) : relPath;
            const baseName = fileName.replace(/\.[^/.]+$/, '').trim().toLowerCase();
            const externalLrc =
              lrcByDirBase.get(`${dirPrefix}/${baseName}`) ||
              (lrcBaseCount.get(baseName) === 1 ? (lrcByBase.get(baseName) || '') : '');

            let existing = findDuplicateTrack({ nativePath: relPath, fileName, index: trackIdx });
            if (existing) {
              let dirty = false;
              if (!existing.isNativeDoc || existing.nativePath !== relPath) {
                existing.isNativeDoc = true;
                existing.nativePath = relPath;
                trackIdx.add(existing);
                dirty = true;
              }
              if (externalLrc && !existing.lrc) {
                existing.lrc = externalLrc;
                dirty = true;
              }
              if (dirty) await dbPut('tracks', toStorableTrackRecord(existing));
              newlyAddedTracks.push(existing);
              skippedCount++;
              continue;
            }

            let meta = {
              title: fileName.replace(/\.[^/.]+$/, '').trim() || '未知曲目',
              artist: '未知歌手',
              album: '未知专辑',
              lrc: '',
              cover: ''
            };
            try {
              const url = await resolveNativeDocUrl(relPath);
              if (url) {
                const resp = await fetch(url, { headers: { Range: 'bytes=0-2097151' } });
                if (resp.ok || resp.status === 206) {
                  const buf = await resp.arrayBuffer();
                  const sliceBuf = buf.byteLength > 3 * 1024 * 1024 ? buf.slice(0, 3 * 1024 * 1024) : buf;
                  meta = await extractEmbeddedMetadata(sliceBuf, fileName);
                }
              }
            } catch {}

            existing = findDuplicateTrack({ nativePath: relPath, fileName, title: meta.title, artist: meta.artist, index: trackIdx });
            if (existing) {
              if (externalLrc && !existing.lrc) {
                existing.lrc = externalLrc;
                await dbPut('tracks', toStorableTrackRecord(existing));
              }
              skippedCount++;
              continue;
            }

            const trk = {
              id: `nat_${hashNativeKey(relPath)}_${relPath.length}`,
              isNativeDoc: true,
              nativePath: relPath,
              fileName,
              title: meta.title,
              artist: meta.artist,
              album: meta.album,
              year: meta.year || '',
              cover: meta.cover || DEFAULT_APP_COVER,
              hasEmbeddedCover: Boolean(meta.cover),
              lrc: externalLrc || meta.lrc || '',
              audioSpec: meta.audioSpec || null,
              duration: 0,
              addedAt: Date.now()
            };
            state.tracks.unshift(trk);
            trackIdx.add(trk);
            newlyAddedTracks.push(trk);
            await dbPut('tracks', toStorableTrackRecord(trk));
            addedCount++;
            await new Promise((r) => setTimeout(r, 15));
          }

          const relinkedCount = await reconcilePendingBackupManifest(newlyAddedTracks);
          refreshLibraryQueueIfAppropriate();
          renderLibrary();
          if (showFeedback) {
            const dirLabel = rootSubdir ? `「${rootSubdir}」` : '根目录';
            const relinkSuffix = relinkedCount > 0 ? `，已恢复关联 ${relinkedCount} 首备份曲目` : '';
            const warnSuffix = failedDirs.length ? `（${failedDirs.length} 个子目录读取失败已跳过）` : '';
            showToast(addedCount > 0 ? `从${dirLabel}新增 ${addedCount} 首，跳过 ${skippedCount} 首重复${relinkSuffix}${warnSuffix}` : `扫描${dirLabel}完成（共 ${audioPaths.length} 首，无新增）${relinkSuffix}${warnSuffix}`);
          }
          return addedCount;
        } finally {
          isScanningNativeDocs = false;
        }
      }

      async function resolveTrackFile(rawTrack, requestPermission = false) {
        if (!rawTrack) return null;
        if (sessionFileMap.has(rawTrack.id)) return sessionFileMap.get(rawTrack.id);
        if (rawTrack.fileHandle) {
          try {
            let perm = await rawTrack.fileHandle.queryPermission({ mode: 'read' });
            if (perm !== 'granted' && requestPermission) {
              perm = await rawTrack.fileHandle.requestPermission({ mode: 'read' });
            }
            if (perm === 'granted') {
              const file = await rawTrack.fileHandle.getFile();
              sessionFileMap.set(rawTrack.id, file);
              return file;
            }
          } catch {}
        }
        if (rawTrack.blob) return rawTrack.blob;
        return null;
      }

      // =========================================================================
      // ACOUSTIC SPEC BADGE & LRC SYNCED LYRICS PARSER (BILINGUAL + ZERO-REFLOW)
      // =========================================================================
      function safeJsonParse(raw, fallback = null) {
        if (raw == null) return fallback;
        if (typeof raw !== 'string') return raw;
        try { return JSON.parse(raw); } catch { return fallback; }
      }

      function getTrackQualityBadge(track) {
        if (!track) return 'AUDIO';
        const spec = state.trackSpecs[track.id] || track.audioSpec || null;
        if (spec) {
          const sr = Number(spec.sampleRate || 0);
          const bd = Number(spec.bitDepth || 0);
          const codec = String(spec.codec || '').toUpperCase();
          if ((codec === 'FLAC' || codec === 'WAV' || codec === 'ALAC') && (bd >= 24 || sr > 48000)) return 'HI-RES';
          if (codec === 'FLAC' || codec === 'WAV' || codec === 'ALAC') return 'LOSSLESS';
          if (Number(spec.bitrate || 0) >= 280000) return 'HQ 320K';
          if (codec) return codec;
        }
        const resolvedBr = Number(track._resolvedBr || 0);
        if (resolvedBr > 0) {
          if (resolvedBr >= 1000) return 'HI-RES';
          if (resolvedBr >= 700) return 'LOSSLESS';
          if (resolvedBr >= 280) return 'HQ';
          return 'STD';
        }
        const q = String(track._resolvedQuality || '').toLowerCase();
        if (q === 'hires' || q === 'jymaster' || q === 'sky') return 'HI-RES';
        if (q === 'flac' || q === 'lossless' || q === 'sq') return 'LOSSLESS';
        if (q === '320' || q === 'exhigh' || q === 'hq') return 'HQ 320K';
        const fn = String(track.fileName || track.nativePath || track.src || '').toLowerCase();
        if (fn.endsWith('.flac') || fn.endsWith('.wav')) return 'LOSSLESS';
        if (fn.endsWith('.m4a') || fn.endsWith('.aac')) return 'AAC';
        if (fn.endsWith('.mp3')) return 'MP3';
        return 'AUDIO';
      }

      // Unified word-level lyric parser: NetEase YRC / KuGou KRC / QQ QRC (decrypted) / Enhanced LRC (<mm:ss.xx>)
      function parseWordLyrics(rawStr) {
        if (!rawStr || typeof rawStr !== 'string') return [];
        let src = rawStr;
        // Unwrap optional QQ QRC XML container (<Lyric_1 LyricContent="...">)
        const xmlMatch = src.match(/LyricContent\s*=\s*"([^"]+)"/i);
        if (xmlMatch && xmlMatch[1]) {
          src = xmlMatch[1]
            .replace(/&apos;/gi, "'")
            .replace(/&quot;/gi, '"')
            .replace(/&lt;/gi, '<')
            .replace(/&gt;/gi, '>')
            .replace(/&amp;/gi, '&')
            .replace(/&#10;/g, '\n')
            .replace(/&#13;/g, '');
        }
        const lines = src.split(/\r?\n/);
        const out = [];

        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line || line.startsWith('{')) continue;

          // Format 1/2/3: [lineStartMs,lineDurMs]body
          const headerM = line.match(/^\[(\d+),(\d+)\](.*)$/);
          if (headerM) {
            const lineStartMs = parseInt(headerM[1], 10);
            const lineDurMs = parseInt(headerM[2], 10);
            const body = headerM[3] || '';
            if (!body.trim()) continue;
            const words = [];

            // 1a. KuGou KRC: <offsetMs,durMs,0>word
            if (/<\d+,\d+,\d+>/.test(body)) {
              const reKrc = /<(\d+),(\d+),\d+>([^<]*)/g;
              let wm;
              while ((wm = reKrc.exec(body)) !== null) {
                const seg = wm[3];
                if (!seg) continue;
                const ws = (lineStartMs + parseInt(wm[1], 10)) / 1000;
                const wd = Math.max(0.03, parseInt(wm[2], 10) / 1000);
                words.push({ text: seg, start: ws, end: ws + wd });
              }
            }
            // 1b. NetEase YRC: (absStartMs,durMs,0)word
            else if (/^\(\d+,\d+,\d+\)/.test(body.trim()) || /\(\d+,\d+,\d+\)[^(]+/.test(body)) {
              const reYrc = /\((\d+),(\d+),\d+\)([^(]*)/g;
              let wm;
              while ((wm = reYrc.exec(body)) !== null) {
                const seg = wm[3];
                if (!seg) continue;
                const ws = parseInt(wm[1], 10) / 1000;
                const wd = Math.max(0.03, parseInt(wm[2], 10) / 1000);
                words.push({ text: seg, start: ws, end: ws + wd });
              }
            }
            // 1c. QQ QRC: word(absStartMs,durMs)
            else if (/\(\d+,\d+\)/.test(body)) {
              const reQrc = /([^(]*?)\((\d+),(\d+)\)/g;
              let wm;
              while ((wm = reQrc.exec(body)) !== null) {
                const seg = wm[1];
                if (!seg) continue;
                const ws = parseInt(wm[2], 10) / 1000;
                const wd = Math.max(0.03, parseInt(wm[3], 10) / 1000);
                words.push({ text: seg, start: ws, end: ws + wd });
              }
            }

            if (words.length) {
              const fullText = words.map((w) => w.text).join('').trim();
              if (fullText && !/^\/+$/.test(fullText)) {
                out.push({
                  time: lineStartMs / 1000,
                  end: (lineStartMs + Math.max(200, lineDurMs)) / 1000,
                  text: fullText,
                  words
                });
              }
            }
            continue;
          }

          // Format 4: Enhanced LRC [mm:ss.xx]<mm:ss.xx>word<mm:ss.xx>word
          const elrcHead = line.match(/^\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\](.*)$/);
          if (elrcHead && /<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>/.test(elrcHead[4])) {
            const lineStart = parseInt(elrcHead[1], 10) * 60 + parseInt(elrcHead[2], 10) + parseInt((elrcHead[3] || '0').padEnd(3, '0').slice(0, 3), 10) / 1000;
            const body = elrcHead[4];
            const tagRe = /<(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?>([^<]*)/g;
            const rawTokens = [];
            const firstTagIdx = body.search(/<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>/);
            if (firstTagIdx > 0) {
              const leadingText = body.slice(0, firstTagIdx).replace(/^\s+/, '');
              if (leadingText) rawTokens.push({ start: lineStart, text: leadingText });
            }
            let tm;
            while ((tm = tagRe.exec(body)) !== null) {
              const ts = parseInt(tm[1], 10) * 60 + parseInt(tm[2], 10) + parseInt((tm[3] || '0').padEnd(3, '0').slice(0, 3), 10) / 1000;
              rawTokens.push({ start: ts, text: tm[4] || '' });
            }
            const words = [];
            for (let i = 0; i < rawTokens.length; i++) {
              const cur = rawTokens[i];
              if (!cur.text) continue;
              const nextStart = i + 1 < rawTokens.length ? rawTokens[i + 1].start : (cur.start + 0.35);
              words.push({ text: cur.text, start: cur.start, end: Math.max(cur.start + 0.04, nextStart) });
            }
            if (words.length) {
              const fullText = words.map((w) => w.text).join('').trim();
              if (fullText && !/^\/+$/.test(fullText)) {
                out.push({
                  time: lineStart,
                  end: words[words.length - 1].end,
                  text: fullText,
                  words
                });
              }
            }
          }
        }
        out.sort((a, b) => a.time - b.time);
        return out;
      }

      function parseLrcSingle(lrcStr) {
        if (!lrcStr || typeof lrcStr !== 'string') return [];
        const lines = lrcStr.split(/\r?\n/);
        const entries = [];
        const timeRegex = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
        const elrcInlineRe = /<(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?>/g;

        for (const rawLine of lines) {
          const matches = [...rawLine.matchAll(timeRegex)];
          if (!matches.length) continue;
          const bodyAfterTags = rawLine.replace(timeRegex, '').trim();
          if (!bodyAfterTags) continue;
          const hasInlineElrc = elrcInlineRe.test(bodyAfterTags);
          elrcInlineRe.lastIndex = 0;
          const text = hasInlineElrc ? bodyAfterTags.replace(elrcInlineRe, '').trim() : bodyAfterTags;
          if (!text || /^\/+$/.test(text)) continue;

          let inlineWords = null;
          if (hasInlineElrc && matches.length === 1) {
            const parsedOne = parseWordLyrics(rawLine);
            if (parsedOne.length && parsedOne[0].words && parsedOne[0].words.length) {
              inlineWords = parsedOne[0].words;
            }
          }

          for (const m of matches) {
            const min = parseInt(m[1], 10);
            const sec = parseInt(m[2], 10);
            // Fix 1-digit fractional seconds ([01:12.5] -> 0.500s instead of 0.05s)
            const msRaw = (m[3] || '0').padEnd(3, '0').slice(0, 3);
            const frac = parseInt(msRaw, 10) / 1000;
            const entry = { time: min * 60 + sec + frac, text };
            if (inlineWords) {
              entry.words = inlineWords;
              entry.end = inlineWords[inlineWords.length - 1].end;
            }
            entries.push(entry);
          }
        }
        entries.sort((a, b) => a.time - b.time);
        return entries;
      }

      function parseLrcText(lrcStr, transLrcStr = '', romaLrcStr = '', yrcStr = '') {
        let primary = parseLrcSingle(lrcStr);
        const wordLines = yrcStr ? parseWordLyrics(yrcStr) : [];
        if (!primary.length && wordLines.length) {
          primary = wordLines.map((w) => ({ time: w.time, end: w.end, text: w.text, words: w.words }));
        } else if (!primary.length && lrcStr && /^\[\d+,\d+\]/m.test(lrcStr)) {
          // Support direct KRC/YRC/QRC pasted or imported as .lrc
          const directWords = parseWordLyrics(lrcStr);
          if (directWords.length) primary = directWords;
        } else if (primary.length && wordLines.length) {
          // Attach real word-level timings onto matching primary lines (tight timestamp + text similarity match)
          const normKey = (s) => String(s || '').toLowerCase().replace(/[\s.,!?;:'"()（）【】—\-~…、。！？]+/g, '');
          const usedWordIdx = new Set();
          for (const item of primary) {
            if (item.words && item.words.length) continue;
            const itemNorm = normKey(item.text);
            let bestIdx = -1;
            let bestScore = Infinity;
            for (let wi = 0; wi < wordLines.length; wi++) {
              if (usedWordIdx.has(wi)) continue;
              const wl = wordLines[wi];
              const diff = Math.abs(wl.time - item.time);
              if (diff > 0.65) continue;
              const sameText = itemNorm && itemNorm === normKey(wl.text);
              const score = sameText ? diff * 0.25 : diff + 0.22;
              if (score < bestScore) {
                bestScore = score;
                bestIdx = wi;
              }
            }
            if (bestIdx >= 0) {
              usedWordIdx.add(bestIdx);
              const wl = wordLines[bestIdx];
              item.words = wl.words;
              item.end = wl.end;
            }
          }
        }
        if (!primary.length) return [];
        const transList = transLrcStr ? parseLrcSingle(transLrcStr) : [];
        const romaList = romaLrcStr ? parseLrcSingle(romaLrcStr) : [];
        const attachSub = (targetList, field) => {
          if (!targetList.length) return;
          for (const item of primary) {
            let best = null;
            let bestDiff = 0.45;
            for (const cand of targetList) {
              const diff = Math.abs(cand.time - item.time);
              if (diff <= bestDiff) {
                bestDiff = diff;
                best = cand.text;
              }
            }
            if (best && best !== item.text) item[field] = best;
          }
        };
        attachSub(transList, 'trans');
        attachSub(romaList, 'roma');
        return primary;
      }

      function getTrackDisplay(rawTrack) {
        if (!rawTrack) return null;
        const cm = state.customMeta[rawTrack.id] || {};
        const customLrc = state.customLyrics[rawTrack.id];
        return {
          ...rawTrack,
          title: cm.title || rawTrack.title || '未知曲目',
          artist: cm.artist || rawTrack.artist || '未知歌手',
          album: cm.album || rawTrack.album || '未知专辑',
          cover: cm.cover || rawTrack._coverDataUrl || rawTrack.cover || DEFAULT_APP_COVER,
          lrc: customLrc !== undefined ? customLrc : rawTrack.lrc || '',
          tlyric: customLrc !== undefined ? '' : (rawTrack.tlyric || ''),
          romalrc: customLrc !== undefined ? '' : (rawTrack.romalrc || ''),
          ylrc: customLrc !== undefined ? '' : (rawTrack.ylrc || '')
        };
      }

      function buildBounceCharsHtml(text) {
        const chars = Array.from(String(text || ''));
        return chars
          .map((ch, idx) => {
            const delay = Math.min(idx * 34, 950);
            const displayChar = ch === ' ' ? '&nbsp;' : escapeHtml(ch);
            return `<span class="lyric-char" style="--char-delay:${delay}ms;">${displayChar}</span>`;
          })
          .join('');
      }

      function applyLyricStyleUI() {
        let style = state.diy.lyricStyle || 'focus';
        if (!['focus', 'karaoke', 'neon', 'bounce'].includes(style)) style = 'focus';
        const labels = {
          focus: '✨ 景深聚焦',
          karaoke: '🌈 流光渐变',
          neon: '💫 霓虹脉冲',
          bounce: '⌨️ 逐字弹跳'
        };
        const shortNames = {
          focus: '景深聚焦',
          karaoke: '流光渐变',
          neon: '霓虹脉冲',
          bounce: '逐字弹跳'
        };
        const styleStatusEl = $('np-lyric-style-status');
        if (styleStatusEl) styleStatusEl.textContent = shortNames[style] || '景深聚焦';

        const staggerOn = Boolean(state.diy.lyricStagger);
        const spatial3dOn = Boolean(state.diy.lyric3d);
        const container = $('lyrics-scroll-container');
        if (container) {
          container.classList.remove('lyrics-style-focus', 'lyrics-style-karaoke', 'lyrics-style-neon', 'lyrics-style-bounce');
          container.classList.add(`lyrics-style-${style}`);
          container.classList.toggle('lyrics-opt-stagger', staggerOn);
          container.classList.toggle('lyrics-opt-3d', spatial3dOn);
        }

        const staggerBtn = $('btn-np-lyric-stagger');
        if (staggerBtn) {
          staggerBtn.classList.toggle('bg-sky-500', staggerOn);
          staggerBtn.classList.toggle('justify-end', staggerOn);
          staggerBtn.classList.toggle('bg-white/15', !staggerOn);
          staggerBtn.classList.toggle('justify-start', !staggerOn);
        }
        const l3dBtn = $('btn-np-lyric-3d');
        if (l3dBtn) {
          l3dBtn.classList.toggle('bg-sky-500', spatial3dOn);
          l3dBtn.classList.toggle('justify-end', spatial3dOn);
          l3dBtn.classList.toggle('bg-white/15', !spatial3dOn);
          l3dBtn.classList.toggle('justify-start', !spatial3dOn);
        }
        const islandRow = $('row-np-island-lyrics');
        if (islandRow) {
          islandRow.classList.toggle('hidden', !hasIosAudioBridge());
        }
        const islandBtn = $('btn-np-island-lyrics');
        if (islandBtn) {
          const onIsland = state.diy.islandLyrics !== false;
          islandBtn.classList.toggle('bg-sky-500', onIsland);
          islandBtn.classList.toggle('justify-end', onIsland);
          islandBtn.classList.toggle('bg-white/15', !onIsland);
          islandBtn.classList.toggle('justify-start', !onIsland);
        }
        const pipRow = $('row-np-pip-lyrics');
        if (pipRow) {
          pipRow.classList.toggle('hidden', !hasIosAudioBridge());
        }
        const pipBtn = $('btn-np-pip-lyrics');
        if (pipBtn) {
          const onPip = Boolean(state.diy.pipLyrics);
          pipBtn.classList.toggle('bg-sky-500', onPip);
          pipBtn.classList.toggle('justify-end', onPip);
          pipBtn.classList.toggle('bg-white/15', !onPip);
          pipBtn.classList.toggle('justify-start', !onPip);
        }
        const andOvRow = $('row-np-android-overlay-lyrics');
        if (andOvRow) {
          andOvRow.classList.toggle('hidden', !hasAndroidAudioBridge());
        }
        const andOvBtn = $('btn-np-android-overlay-lyrics');
        if (andOvBtn) {
          const onAndOv = Boolean(state.diy.androidOverlayLyrics);
          andOvBtn.classList.toggle('bg-sky-500', onAndOv);
          andOvBtn.classList.toggle('justify-end', onAndOv);
          andOvBtn.classList.toggle('bg-white/15', !onAndOv);
          andOvBtn.classList.toggle('justify-start', !onAndOv);
        }

        document.querySelectorAll('.lyric-style-opt-btn').forEach((btn) => {
          const active = btn.dataset.lyricStyle === style;
          btn.classList.toggle('bg-white/20', active);
          btn.classList.toggle('text-white', active);
          btn.classList.toggle('bg-white/8', !active);
          btn.classList.toggle('text-white/75', !active);
        });
      }

      function getLyricSubText(item) {
        if (!item) return '';
        const mode = state.diy.lyricTransMode || 'trans';
        if (mode === 'off') return '';
        if (mode === 'roma') return item.roma || item.trans || '';
        return item.trans || item.roma || '';
      }

      function syncLyricTransToggleUI() {
        const btn = $('btn-lyric-trans-toggle');
        if (!btn) return;
        const hasTrans = state.parsedLyrics.some((x) => Boolean(x.trans));
        const hasRoma = state.parsedLyrics.some((x) => Boolean(x.roma));
        btn.classList.remove('hidden');
        if (!hasTrans && !hasRoma) {
          btn.textContent = '译';
          btn.classList.add('is-disabled', 'is-trans-off');
          btn.classList.remove('is-trans-active');
          return;
        }
        btn.classList.remove('is-disabled');
        const mode = state.diy.lyricTransMode || 'trans';
        if (mode === 'off') {
          btn.textContent = '译';
          btn.classList.remove('is-trans-active');
          btn.classList.add('is-trans-off');
        } else if (mode === 'roma' && hasRoma) {
          btn.textContent = '音';
          btn.classList.add('is-trans-active');
          btn.classList.remove('is-trans-off');
        } else {
          btn.textContent = hasTrans ? '译' : '音';
          btn.classList.add('is-trans-active');
          btn.classList.remove('is-trans-off');
        }
      }

      function buildWordSyncHtml(words) {
        return words.map((w) => {
          const safe = escapeHtml(w.text).replace(/ {2,}/g, (m) => '&nbsp;'.repeat(m.length));
          return `<span class="lyric-w" data-ws="${w.start.toFixed(3)}" data-we="${w.end.toFixed(3)}" style="--wp:0;">${safe}</span>`;
        }).join('');
      }

      function buildLyricInnerHtml(item, useBounce = false, useWordSync = false) {
        let mainHtml;
        if (useBounce) mainHtml = buildBounceCharsHtml(item.text);
        else if (useWordSync && Array.isArray(item.words) && item.words.length) mainHtml = buildWordSyncHtml(item.words);
        else mainHtml = escapeHtml(item.text);
        const sub = getLyricSubText(item);
        return sub ? `${mainHtml}<span class="lyric-sub-line">${escapeHtml(sub)}</span>` : mainHtml;
      }

      let _npWordSweepRaf = 0;
      let _npWordSweepEls = [];
      let _npWordSweepLineIdx = -1;

      function paintActiveLyricWordSweep(effectiveTime) {
        if (!_npWordSweepEls.length) return;
        for (let i = 0; i < _npWordSweepEls.length; i++) {
          const el = _npWordSweepEls[i];
          const ws = el._ws;
          const we = el._we;
          const p = effectiveTime <= ws ? 0 : effectiveTime >= we ? 1 : (effectiveTime - ws) / Math.max(0.025, we - ws);
          if (el._lastProgress === p) continue;
          el._lastProgress = p;
          el.style.setProperty('--wp', p.toFixed(3));
          el.classList.toggle('is-lit', p > 0.08 && p < 0.99);
        }
      }

      function syncActiveLyricWordSweepLoop() {
        const isNpOpen = Boolean(nowPlayingModal && !nowPlayingModal.classList.contains('translate-y-full'));
        const curItem = state.activeLyricIdx >= 0 ? state.parsedLyrics[state.activeLyricIdx] : null;
        const hasWords = Boolean(curItem && Array.isArray(curItem.words) && curItem.words.length && (state.diy.lyricStyle || 'focus') !== 'bounce');
        const shouldRun = Boolean(!document.hidden && isNpOpen && currentNpTabName === 'lyrics' && state.isPlaying && hasWords && _npWordSweepEls.length);
        if (!shouldRun) {
          if (_npWordSweepRaf) {
            cancelAnimationFrame(_npWordSweepRaf);
            _npWordSweepRaf = 0;
          }
          if (isNpOpen && currentNpTabName === 'lyrics' && hasWords && _npWordSweepEls.length) {
            const offset = state.lyricOffsets[state.currentTrackId] || 0;
            paintActiveLyricWordSweep(getPrecisePlaybackTime() + offset);
          }
          return;
        }
        if (_npWordSweepRaf) return;
        const tick = () => {
          const openNow = Boolean(nowPlayingModal && !nowPlayingModal.classList.contains('translate-y-full'));
          if (document.hidden || !openNow || currentNpTabName !== 'lyrics' || !state.isPlaying || !_npWordSweepEls.length) {
            _npWordSweepRaf = 0;
            return;
          }
          const offset = state.lyricOffsets[state.currentTrackId] || 0;
          paintActiveLyricWordSweep(getPrecisePlaybackTime() + offset);
          _npWordSweepRaf = requestAnimationFrame(tick);
        };
        _npWordSweepRaf = requestAnimationFrame(tick);
      }

      let cachedLyricLineEls = [];
      let lastLyricPaintedRange = { min: 0, max: -1 };

      function renderLyricsList() {
        const container = $('lyrics-scroll-container');
        // The old nodes and their animation frames belong to the previous rendering.
        if (lyricScrollAnimRaf) cancelAnimationFrame(lyricScrollAnimRaf);
        lyricScrollAnimRaf = 0;
        if (_npWordSweepRaf) cancelAnimationFrame(_npWordSweepRaf);
        _npWordSweepRaf = 0;
        _npWordSweepEls = [];
        _npWordSweepLineIdx = -1;
        applyLyricStyleUI();
        syncLyricTransToggleUI();
        const rawTrack = state.tracks.find((t) => t.id === state.currentTrackId);
        const displayTrack = rawTrack ? getTrackDisplay(rawTrack) : null;

        if (!state.parsedLyrics.length) {
          cachedLyricLineEls = [];
          lastLyricPaintedRange = { min: 0, max: -1 };
          const rawPlain = (displayTrack?.lrc || '').trim();
          if (rawPlain) {
            const plainLines = rawPlain
              .split(/\r?\n/)
              .map((l) => l.trim())
              .filter(Boolean);
            container.innerHTML = `
              <div class="space-y-4 py-6">
                <div class="inline-block px-3 py-1 rounded-full bg-white/10 text-[11px] text-white/60">纯文本歌词（无时间轴）</div>
                ${plainLines.map((line) => `<p class="text-base sm:text-lg font-semibold text-white/85 leading-relaxed">${escapeHtml(line)}</p>`).join('')}
              </div>`;
            $('np-mini-lyric-1').textContent = plainLines[0] || '纯文本歌词';
            $('np-mini-lyric-2').textContent = plainLines[1] || '轻触查看完整歌词';
            state.activeLyricIdx = -1;
            pushNativeLyricsToBridge();
            if (typeof updateCoverFlowLiveLyric === 'function') updateCoverFlowLiveLyric(true);
            return;
          }

          container.innerHTML = `
            <div class="text-center py-12 space-y-3">
              <p class="text-base font-medium text-white/60">暂无同步歌词</p>
              <p class="text-xs text-white/40">可导入同名 .lrc 文件，或点击右上角设置中的「编辑 LRC 歌词」添加</p>
            </div>`;
          $('np-mini-lyric-1').textContent = '暂无同步歌词';
          $('np-mini-lyric-2').textContent = '左滑或轻触查看滚动歌词';
          state.activeLyricIdx = -1;
          pushNativeLyricsToBridge();
          if (typeof updateCoverFlowLiveLyric === 'function') updateCoverFlowLiveLyric(true);
          return;
        }

        container.innerHTML = state.parsedLyrics
          .map((item, idx) => {
            const note = typeof getTrackLyricNote === 'function' ? getTrackLyricNote(state.currentTrackId, item) : null;
            const noteTag = note ? `<span class="lyric-note-pill-tag">✎${note.mood ? ' ' + escapeHtml(note.mood) : ''}</span>` : '';
            return `<div data-lyric-idx="${idx}" data-lyric-time="${item.time}" class="lyric-line lyric-far font-bold leading-snug cursor-pointer py-1${note ? ' has-lyric-note' : ''}">${buildLyricInnerHtml(item, false)}${noteTag}</div>`;
          })
          .join('');

        cachedLyricLineEls = Array.from(container.querySelectorAll('.lyric-line'));
        lastLyricPaintedRange = { min: 0, max: -1 };

        // Event delegation on container (tap to seek, 500ms long-press to open #11 Lyric Note diary)
        if (!container.__fengDelegatedClick) {
          container.__fengDelegatedClick = true;
          let lpTimer = 0;
          let lpFired = false;
          let lpStartX = 0;
          let lpStartY = 0;
          container.addEventListener('pointerdown', (e) => {
            const lineEl = e.target.closest('.lyric-line');
            if (!lineEl) return;
            lpFired = false;
            lpStartX = e.clientX;
            lpStartY = e.clientY;
            const idx = parseInt(lineEl.dataset.lyricIdx, 10);
            if (lpTimer) clearTimeout(lpTimer);
            lpTimer = window.setTimeout(() => {
              lpTimer = 0;
              lpFired = true;
              if (Number.isFinite(idx) && typeof openLyricNoteSheet === 'function') {
                openLyricNoteSheet(idx);
              }
            }, 500);
          });
          container.addEventListener('pointermove', (e) => {
            if (!lpTimer) return;
            if (Math.hypot(e.clientX - lpStartX, e.clientY - lpStartY) > 10) {
              clearTimeout(lpTimer);
              lpTimer = 0;
            }
          });
          const cancelLp = () => {
            if (lpTimer) { clearTimeout(lpTimer); lpTimer = 0; }
          };
          container.addEventListener('pointerup', cancelLp);
          container.addEventListener('pointercancel', cancelLp);
          container.addEventListener('click', (e) => {
            if (lpFired) {
              lpFired = false;
              return;
            }
            const lineEl = e.target.closest('.lyric-line');
            if (!lineEl) return;
            const targetTime = parseFloat(lineEl.dataset.lyricTime);
            const offset = state.lyricOffsets[state.currentTrackId] || 0;
            if (Number.isFinite(targetTime)) {
              audio.currentTime = Math.max(0, targetTime - offset);
              state.lyricsUserScrolling = false;
              container.classList.remove('lyrics-unblurred');
              syncActiveLyric(true);
            }
          });
        }

        state.activeLyricIdx = -1;
        pushNativeLyricsToBridge();
        syncActiveLyric(true);
      }

      function pushNativeLyricsToBridge() {
        if (!hasNativeAudioBridge()) return;
        postNativeAudioMessage({
          action: 'setLyrics',
          lyrics: (state.parsedLyrics || []).map((item) => ({ t: Number(item.time) || 0, text: String(item.text || '') })),
          offset: Number(state.lyricOffsets[state.currentTrackId] || 0)
        });
      }

      let lyricScrollAnimRaf = 0;

      // Deterministic offsetTop-based smooth lyric scroll (100% immune to CSS transform feedback loops!)
      function smoothScrollLyricsToLine(container, lineEl, immediate = false) {
        if (!container || !lineEl) return;
        if (lyricScrollAnimRaf) {
          cancelAnimationFrame(lyricScrollAnimRaf);
          lyricScrollAnimRaf = 0;
        }
        const maxTop = Math.max(0, container.scrollHeight - container.clientHeight);
        const targetTop = Math.max(0, Math.min(maxTop, lineEl.offsetTop - container.clientHeight * 0.5 + lineEl.offsetHeight * 0.5));
        if (immediate || Math.abs(container.scrollTop - targetTop) < 1.5) {
          container.scrollTop = targetTop;
          return;
        }
        const startTop = container.scrollTop;
        const delta = targetTop - startTop;
        const duration = Math.max(300, Math.min(540, 320 + Math.abs(delta) * 0.35));
        const t0 = performance.now();
        const step = (ts) => {
          if (state.lyricsUserScrolling) {
            lyricScrollAnimRaf = 0;
            return;
          }
          const p = Math.min(1, (ts - t0) / duration);
          // Quintic ease-out: silky glide with zero overshoot or jitter
          const ease = 1 - Math.pow(1 - p, 4);
          container.scrollTop = startTop + delta * ease;
          if (p < 1) {
            lyricScrollAnimRaf = requestAnimationFrame(step);
          } else {
            lyricScrollAnimRaf = 0;
          }
        };
        lyricScrollAnimRaf = requestAnimationFrame(step);
      }

      function syncActiveLyric(forceScroll = false) {
        if (!state.parsedLyrics.length) return;
        const offset = state.lyricOffsets[state.currentTrackId] || 0;
        const effectiveTime = (audio.currentTime || 0) + offset;

        // Parsed lines are time-ordered. For equal timestamps use the last matching line.
        let lo = 0, hi = state.parsedLyrics.length;
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          if (state.parsedLyrics[mid].time <= effectiveTime) lo = mid + 1;
          else hi = mid;
        }
        const activeIdx = lo - 1;
        const showLines = currentNpTabName === 'lyrics' && isNowPlayingOpen();

        if (typeof syncCoverFlowWordExitFx === 'function') syncCoverFlowWordExitFx(effectiveTime, Boolean(forceScroll));
        if (activeIdx === state.activeLyricIdx && !forceScroll) {
          if (showLines && _npWordSweepEls.length && !_npWordSweepRaf) paintActiveLyricWordSweep(effectiveTime);
          return;
        }
        const prevIdx = state.activeLyricIdx;
        state.activeLyricIdx = activeIdx;
        if (typeof updateLandscapeStageLyric === 'function') updateLandscapeStageLyric();
        if (typeof updateCoverFlowLiveLyric === 'function') updateCoverFlowLiveLyric();

        const curItem = activeIdx >= 0 ? state.parsedLyrics[activeIdx] : state.parsedLyrics[0];
        const nextItem = activeIdx >= 0 ? state.parsedLyrics[activeIdx + 1] : state.parsedLyrics[1];
        if (typeof syncFloatingLyricNoteBubble === 'function') syncFloatingLyricNoteBubble(activeIdx >= 0 ? curItem : null, activeIdx);
        const curLine = curItem?.text || '';
        const curSub = getLyricSubText(curItem);
        const nextLine = curSub || nextItem?.text || (activeIdx >= 0 ? '— ♪ —' : '左滑或轻触查看滚动歌词');
        $('np-mini-lyric-1').textContent = curLine;
        $('np-mini-lyric-2').textContent = nextLine;
        if (hasNativeAudioBridge() && curLine) {
          postNativeAudioMessage({
            action: 'updateLyric',
            lyricLine: curLine,
            nextLyricLine: nextLine || ''
          });
        }

        // Keep the mini card, native lyrics and notes current, but paint the list only on its tab.
        if (!showLines) return;
        const isBounceMode = (state.diy.lyricStyle || 'focus') === 'bounce';
        const container = $('lyrics-scroll-container');
        const lineEls = cachedLyricLineEls.length ? cachedLyricLineEls : Array.from(container.querySelectorAll('.lyric-line'));
        if (!lineEls.length) return;
        const staggerOn = Boolean(state.diy.lyricStagger);
        const moveDir = activeIdx >= prevIdx ? 1 : -1;

        // Windowed update: only touch lines within active/prev visibility radius (eliminates O(N) style thrash)
        const baseCenter = activeIdx >= 0 ? activeIdx : 0;
        const newMin = Math.max(0, baseCenter - 7);
        const newMax = Math.min(lineEls.length - 1, baseCenter + 7);
        // A seek can jump thousands of lines. Visit the old and new neighborhoods only.
        const previous = lastLyricPaintedRange;
        lastLyricPaintedRange = { min: newMin, max: newMax };
        const first = previous.max < 0 ? newMin : Math.min(newMin, previous.min);
        const last = Math.max(previous.max, newMax);
        for (let idx = first; idx <= last; idx++) {
          if (idx > previous.max && idx < newMin) idx = newMin;
          else if (idx > newMax && idx < previous.min) idx = previous.min;
          const el = lineEls[idx];
          if (!el) continue;
          const rel = activeIdx >= 0 ? idx - activeIdx : idx;
          const dist = Math.abs(rel);

          if (staggerOn) {
            // Active line arrives immediately (0ms); neighboring lines ripple monotonically (capped at 180ms so fast verses never lag or twitch)
            const waveStep = rel === 0 ? 0 : (moveDir >= 0 ? (rel > 0 ? rel : Math.min(2, dist)) : (rel < 0 ? dist : Math.min(2, rel)));
            const delayMs = Math.min(180, waveStep * 36);
            const staggerY = rel < 0 ? Math.max(-7, rel * 2.5) : rel === 0 ? 0 : Math.min(14, rel * 3.5);
            el.style.setProperty('--lyric-stagger-delay', `${delayMs}ms`);
            el.style.setProperty('--lyric-stagger-y', `${staggerY.toFixed(1)}px`);
          } else {
            el.style.setProperty('--lyric-stagger-delay', '0ms');
            el.style.setProperty('--lyric-stagger-y', '0px');
          }

          if (state.diy.lyric3d) {
            const rx = Math.max(-34, Math.min(34, -rel * 11.5));
            const tz = dist === 0 ? 46 : dist === 1 ? -18 : dist === 2 ? -50 : -Math.min(96, 54 + (dist - 2) * 18);
            const sc = dist === 0 ? 1.06 : dist === 1 ? 0.965 : dist === 2 ? 0.915 : 0.86;
            const op = dist === 0 ? 1 : dist === 1 ? 0.58 : dist === 2 ? 0.34 : 0.16;
            const bl = dist === 0 ? 0 : dist === 1 ? 0.35 : dist === 2 ? 0.95 : 1.65;
            el.style.setProperty('--lyric-3d-rx', `${rx}deg`);
            el.style.setProperty('--lyric-3d-tz', `${tz}px`);
            el.style.setProperty('--lyric-3d-sc', String(sc));
            el.style.setProperty('--lyric-3d-op', String(op));
            el.style.setProperty('--lyric-3d-blur', `${bl}px`);
          }

          el.classList.toggle('lyric-active', idx === activeIdx);
          el.classList.toggle('lyric-near', idx !== activeIdx && dist <= 2);
          el.classList.toggle('lyric-far', dist > 2);
          const item = state.parsedLyrics[idx];
          if (idx === activeIdx) {
            const hasWordTimings = Boolean(!isBounceMode && Array.isArray(item?.words) && item.words.length);
            el.classList.toggle('has-word-sync', hasWordTimings);
            if (isBounceMode && (prevIdx !== activeIdx || forceScroll)) {
              el.innerHTML = buildLyricInnerHtml(item, true, false);
              _npWordSweepEls = [];
              _npWordSweepLineIdx = -1;
            } else if (hasWordTimings && (prevIdx !== activeIdx || forceScroll || _npWordSweepLineIdx !== activeIdx || !el.querySelector('.lyric-w'))) {
              el.innerHTML = buildLyricInnerHtml(item, false, true);
              _npWordSweepLineIdx = activeIdx;
              _npWordSweepEls = Array.from(el.querySelectorAll('.lyric-w')).map((sp) => {
                sp._ws = parseFloat(sp.dataset.ws) || 0;
                sp._we = parseFloat(sp.dataset.we) || (sp._ws + 0.15);
                return sp;
              });
              paintActiveLyricWordSweep(effectiveTime);
            } else if (!isBounceMode && !hasWordTimings) {
              if (el.querySelector('.lyric-char') || el.querySelector('.lyric-w')) {
                el.innerHTML = buildLyricInnerHtml(item, false, false);
              }
              _npWordSweepEls = [];
              _npWordSweepLineIdx = -1;
            }
          } else {
            el.classList.toggle('has-word-sync', false);
            if (el.querySelector('.lyric-char') || el.querySelector('.lyric-w')) {
              el.innerHTML = buildLyricInnerHtml(item, false, false);
            }
          }
        }
        if (activeIdx < 0) {
          _npWordSweepEls = [];
          _npWordSweepLineIdx = -1;
        }
        syncActiveLyricWordSweepLoop();

        if (activeIdx >= 0 && lineEls[activeIdx] && (!state.lyricsUserScrolling || forceScroll)) {
          smoothScrollLyricsToLine(container, lineEls[activeIdx], Boolean(forceScroll));
        }
      }

      // =========================================================================
      // PLAYBACK ENGINE, QUEUE & RECORDING STATS
      // =========================================================================
      function updatePlayStateUI() {
        const musicPlaying = Boolean(state.currentTrackId && audio && !audio.paused && !audio.ended);
        state.isPlaying = musicPlaying;
        const activeVisual = musicPlaying;

        const miniPlay = $('icon-mini-play');
        const miniPause = $('icon-mini-pause');
        const npPlay = $('icon-np-play');
        const npPause = $('icon-np-pause');

        miniPlay.classList.toggle('hidden', activeVisual);
        miniPlay.classList.toggle('flex', !activeVisual);
        miniPause.classList.toggle('hidden', !activeVisual);
        miniPause.classList.toggle('flex', activeVisual);

        npPlay.classList.toggle('hidden', activeVisual);
        npPlay.classList.toggle('flex', !activeVisual);
        npPause.classList.toggle('hidden', !activeVisual);
        npPause.classList.toggle('flex', activeVisual);

        const progressWrap = $('np-progress-wrap');
        if (progressWrap) progressWrap.classList.toggle('is-playing', activeVisual);

        const particleCanvas = $('np-particles-canvas');
        if (particleCanvas) {
          const showParticles = activeVisual && (state.diy.playerEffect || 'off') !== 'off';
          particleCanvas.classList.toggle('opacity-100', showParticles);
          particleCanvas.classList.toggle('opacity-0', !showParticles);
        }
        syncAndroidWidgetState();
        if (typeof syncVisualizerLoops === 'function') syncVisualizerLoops();
        if (typeof syncCanvasNowPlaying === 'function') syncCanvasNowPlaying();
        if (typeof syncCoverFlowNowPlaying === 'function') syncCoverFlowNowPlaying();
        if (typeof syncMotionPosterPlayState === 'function') syncMotionPosterPlayState(activeVisual);
        if (typeof syncLandscapeStagePlayIcon === 'function') syncLandscapeStagePlayIcon();

        const roundedImg = $('np-cover-img-rounded');
        roundedImg.classList.toggle('cover-playing', activeVisual);
        roundedImg.classList.toggle('cover-paused', !activeVisual);

        const vinylRotor = $('vinyl-disc-rotor');
        vinylRotor.classList.toggle('spin-paused', !activeVisual);
        const tonearm = $('vinyl-tonearm');
        if (tonearm) {
          tonearm.style.transform = activeVisual ? 'rotate(2deg)' : 'rotate(-25deg)';
        }

        const discImg = $('np-cover-img-disc');
        discImg.classList.toggle('spin-paused', !activeVisual);
        syncActiveSongRowHighlights();
      }

      function syncActiveSongRowHighlights() {
        const curId = state.currentTrackId;
        const playing = state.isPlaying;
        ['playlist-detail-tracks', 'group-detail-list', 'search-results-container'].forEach((cid) => {
          const box = $(cid);
          if (!box) return;
          const isPlMulti = cid === 'playlist-detail-tracks' && state.plMultiSelectMode;
          if (isPlMulti) return;
          box.querySelectorAll('.song-row[data-track-id]').forEach((row) => {
            const isCur = row.dataset.trackId === curId;
            row.classList.toggle('ring-1', isCur);
            row.classList.toggle('ring-sky-400/65', isCur);
            row.classList.toggle('bg-sky-500/15', isCur);
            const titleEl = row.querySelector('.text-sm.font-semibold');
            if (titleEl) {
              titleEl.classList.toggle('text-sky-300', isCur);
              titleEl.classList.toggle('text-white', !isCur);
            }
            const thumbBox = row.querySelector('.w-12.h-12.rounded-xl');
            if (thumbBox) {
              let overlay = thumbBox.querySelector('.active-playing-overlay');
              if (isCur) {
                if (!overlay) {
                  overlay = document.createElement('div');
                  overlay.className = 'active-playing-overlay absolute inset-0 bg-black/45 flex items-center justify-center';
                  overlay.innerHTML = '<span class="active-dot w-2.5 h-2.5 rounded-full bg-sky-400"></span>';
                  thumbBox.appendChild(overlay);
                }
                const dot = overlay.querySelector('.active-dot');
                if (dot) dot.classList.toggle('animate-ping', playing);
              } else if (overlay) {
                overlay.remove();
              }
            }
          });
        });
        const cdDisc = $('album-cd-disc');
        if (cdDisc && state.activeGroup?.type === 'album') {
          const albumName = state.activeGroup.name;
          const curRaw = state.tracks.find((t) => t.id === curId);
          const curDisp = curRaw ? getTrackDisplay(curRaw) : null;
          const isAlbumPlaying = Boolean(playing && curDisp && curDisp.album === albumName);
          cdDisc.classList.toggle('spin-paused', !isAlbumPlaying);
        }
      }

      function toLocalDateKey(ts = Date.now()) {
        const d = new Date(ts);
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      }

      function recordTrackPlay(trackId) {
        if (!trackId) return;
        const now = Date.now();
        state.stats.totalPlays = (state.stats.totalPlays || 0) + 1;
        if (!state.stats.trackPlays) state.stats.trackPlays = {};
        state.stats.trackPlays[trackId] = (state.stats.trackPlays[trackId] || 0) + 1;
        if (!Array.isArray(state.stats.recentPlays)) state.stats.recentPlays = [];
        state.stats.recentPlays.unshift({ trackId, at: now });
        if (state.stats.recentPlays.length > 30) {
          state.stats.recentPlays = state.stats.recentPlays.slice(0, 30);
        }
        if (!Array.isArray(state.stats.playHistory)) state.stats.playHistory = [];
        state.stats.playHistory.unshift({ trackId, at: now });
        if (state.stats.playHistory.length > 2000) {
          state.stats.playHistory = state.stats.playHistory.slice(0, 2000);
        }
      }

      function syncMediaSessionPosition() {
        if (hasNativeAudioBridge() || nativeAudioState.active) return;
        if (!('mediaSession' in navigator) || typeof navigator.mediaSession.setPositionState !== 'function') return;
        try {
          if (Number.isFinite(audio.duration) && audio.duration > 0) {
            navigator.mediaSession.setPositionState({
              duration: audio.duration,
              playbackRate: audio.playbackRate || 1,
              position: Math.min(audio.duration, Math.max(0, audio.currentTime || 0))
            });
          }
        } catch {}
      }

      window.__fengPrevTrack = () => playPrev();
      window.__fengNextTrack = () => playNext(true);
      window.__fengOpenNowPlaying = () => {
        if (state.currentTrackId) {
          closeAllBottomSheets();
          openNowPlaying();
        }
      };

      // §13 Android Home Screen Widget sync & command bridge (aligned with iOS widget, throttled to 10s progress buckets)
      let lastAndroidWidgetSig = '';
      let lastAndroidWidgetCoverKey = '';
      function syncAndroidWidgetState(force = false) {
        if (!hasAndroidFolderBridge()) return;
        const rawTrack = state.currentTrackId
          ? state.tracks.find((t) => t.id === state.currentTrackId)
          : null;
        const disp = rawTrack ? getTrackDisplay(rawTrack) : null;
        const title = disp ? String(disp.title || 'FENG MUSIC') : '';
        const artist = disp ? String(disp.artist || '') : '';
        const album = disp ? String(disp.album || '') : '';
        const qualityBadge = rawTrack ? getTrackQualityBadge(rawTrack) : 'LOSSLESS';
        const isPlaying = Boolean(disp && audio && !audio.paused && !audio.ended);
        const elapsed = Number.isFinite(audio?.currentTime) ? Math.max(0, audio.currentTime) : 0;
        const duration = Number.isFinite(audio?.duration) && audio.duration > 0 ? audio.duration : (Number(disp?.duration) || 0);
        const rawCover = disp ? String(disp.cover || '') : '';
        const cover = rawCover.startsWith('data:image/') ? rawCover : null;
        const coverSig = cover ? `${cover.length}:${cover.slice(0, 48)}:${cover.slice(-32)}` : '';
        const coverKey = `${disp ? disp.id : ''}|${coverSig}`;
        const coverChanged = force || coverKey !== lastAndroidWidgetCoverKey;
        const progressBucket = duration > 1 ? Math.floor(elapsed / 10) : 0;
        const sig = `${disp ? disp.id : ''}|${title}|${artist}|${album}|${qualityBadge}|${isPlaying ? 1 : 0}|${coverSig}|${progressBucket}`;
        if (!force && sig === lastAndroidWidgetSig) return;
        lastAndroidWidgetSig = sig;
        if (coverChanged) lastAndroidWidgetCoverKey = coverKey;
        const payload = {
          action: 'widgetSync',
          title,
          artist,
          album,
          qualityBadge,
          isPlaying,
          elapsed,
          duration,
          coverChanged
        };
        if (coverChanged) payload.cover = cover;
        postFolderMessage(payload);
      }

      window.__fengWidgetCommand = async (cmd) => {
        try {
          if (cmd === 'toggle') {
            await togglePlayPause();
          } else if (cmd === 'next') {
            await playNext(true);
          } else if (cmd === 'prev') {
            await playPrev();
          }
        } finally {
          syncAndroidWidgetState(true);
        }
      };

      function syncMediaSessionHandlers() {
        if (hasNativeAudioBridge() || nativeAudioState.active) return;
        if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.fengMedia) {
          try { window.webkit.messageHandlers.fengMedia.postMessage('sync'); } catch {}
        }
        if (!('mediaSession' in navigator)) return;
        const ms = navigator.mediaSession;
        const safeSet = (action, handler) => {
          try { ms.setActionHandler(action, handler); } catch {}
        };
        safeSet('seekbackward', null);
        safeSet('seekforward', null);
        safeSet('play', () => {
          if (audio.paused) togglePlayPause();
        });
        safeSet('pause', () => {
          if (!audio.paused) togglePlayPause();
        });
        safeSet('previoustrack', () => playPrev());
        safeSet('nexttrack', () => playNext(true));
        safeSet('seekto', (details) => {
          if (details && Number.isFinite(details.seekTime)) {
            audio.currentTime = Math.max(0, Math.min(audio.duration || details.seekTime, details.seekTime));
            syncMediaSessionPosition();
          }
        });
      }

      let nativeNextUpSeq = 0;
      async function syncNativeNextUp() {
        if (!hasNativeAudioBridge()) return;
        const seq = ++nativeNextUpSeq;
        const postClear = () => {
          nativeAudioState.scheduledNextTrackId = '';
          postNativeAudioMessage({ action: 'setNextUp', trackId: null });
        };
        if (!state.currentTrackId || !state.queue || !state.queue.length || state.sleepStopAfterTrack) {
          postClear();
          return;
        }

        let nextId = null;
        if (state.playMode === 'one') {
          nextId = state.currentTrackId;
        } else if (state.playMode === 'shuffle' && state.queue.length > 1) {
          syncShuffleBag(state.currentTrackId);
          if (!state.shuffleBag.length) {
            refillShuffleBag(state.currentTrackId);
          }
          nextId = state.shuffleBag[0] || null;
        } else {
          const curIdx = state.queue.indexOf(state.currentTrackId);
          const nextIdx = curIdx >= 0 ? (curIdx + 1) % state.queue.length : 0;
          nextId = state.queue[nextIdx] || null;
        }

        if (!nextId) {
          postClear();
          return;
        }
        const nextRaw = state.tracks.find((t) => t.id === nextId);
        if (!nextRaw) {
          postClear();
          return;
        }

        let nextNativeUrl = '';
        if (hasOnlineSources() && isCloudSourceTrack(nextRaw) && typeof OnlineBridge.prefetchNextNativeTrack === 'function') {
          try {
            nextNativeUrl = await OnlineBridge.prefetchNextNativeTrack(nextRaw);
          } catch {}
        } else if (nextRaw.src && /^https?:\/\//i.test(nextRaw.src)) {
          nextNativeUrl = nextRaw.src;
        } else if (nextRaw.isNativeDoc && (nextRaw.nativeUri || nextRaw.nativePath)) {
          nextNativeUrl = await resolveNativeRawFileUri(nextRaw.nativePath, nextRaw.nativeUri || '');
        }
        if (seq !== nativeNextUpSeq) return; // superseded by newer track/queue update
        if (!nextNativeUrl) {
          postClear();
          return;
        }

        const disp = getTrackDisplay(nextRaw);
        const parsedNextLyrics = parseLrcText(disp.lrc, disp.tlyric, disp.romalrc, disp.ylrc);
        const loudnessGain =
          state.audioFx?.loudnessEnabled && Number.isFinite(state.trackLoudness[nextRaw.id])
            ? state.trackLoudness[nextRaw.id]
            : 1;

        nativeAudioState.scheduledNextTrackId = nextRaw.id;
        postNativeAudioMessage({
          action: 'setNextUp',
          forTrackId: state.currentTrackId,
          trackId: nextRaw.id,
          url: nextNativeUrl,
          title: disp.title || 'FENG MUSIC',
          artist: disp.artist || '',
          album: disp.album || '',
          qualityBadge: getTrackQualityBadge(nextRaw),
          duration: Number(nextRaw.duration) || 0,
          cover: disp.cover || '',
          autoPlay: true,
          resumeTime: 0,
          rate: state.playbackRate || 1,
          eqEnabled: Boolean(state.audioFx?.eqEnabled) && !eqAbBypassActive,
          eqGains: (state.audioFx?.eqGains || [0, 0, 0, 0, 0]).map((g) => Math.max(-12, Math.min(12, Number(g) || 0))),
          reverbPreset: String(state.audioFx?.reverbPreset || 'off'),
          fadeEnabled: Boolean(state.audioFx?.fadeEnabled),
          fadeSecs: Number(state.audioFx?.fadeSecs) || 0,
          gaplessEnabled: state.audioFx?.gaplessEnabled !== false,
          loudnessGain,
          lyrics: (parsedNextLyrics || []).map((item) => ({ t: Number(item.time) || 0, text: String(item.text || '') })),
          lyricOffset: Number(state.lyricOffsets[nextRaw.id] || 0),
          pipLyricsEnabled: Boolean(state.diy?.pipLyrics),
          islandLyricsEnabled: state.diy?.islandLyrics !== false
        });
      }

      function applyFetchedLyricsToTrack(rawTrack, fetched) {
        if (!rawTrack || !fetched) return false;
        if (typeof fetched === 'string') {
          if (fetched.trim()) {
            rawTrack.lrc = fetched;
            rawTrack._lrcBundleLoaded = true;
            return true;
          }
          return false;
        }
        if (typeof fetched === 'object') {
          let ok = false;
          if (fetched.lrc && String(fetched.lrc).trim()) { rawTrack.lrc = String(fetched.lrc); ok = true; }
          if (fetched.tlyric && String(fetched.tlyric).trim()) rawTrack.tlyric = String(fetched.tlyric);
          if (fetched.romalrc && String(fetched.romalrc).trim()) rawTrack.romalrc = String(fetched.romalrc);
          if (fetched.ylrc && String(fetched.ylrc).trim()) rawTrack.ylrc = String(fetched.ylrc);
          if (ok) rawTrack._lrcBundleLoaded = true;
          return ok;
        }
        return false;
      }

      async function handleNativeAutoAdvanced(payload = {}) {
        if (state.sleepStopAfterTrack) {
          state.sleepStopAfterTrack = false;
          state.isPlaying = false;
          try { audio.pause(); } catch {}
          if ($('sleep-timer-status')) $('sleep-timer-status').textContent = '未开启';
          if ($('np-sleep-badge')) $('np-sleep-badge').classList.add('hidden');
          updatePlayStateUI();
          if (typeof syncNativeNextUp === 'function') syncNativeNextUp();
          showToast('本首已播完，睡眠定时已暂停播放');
          return;
        }
        const nextId = payload.trackId;
        if (!nextId) return;
        const rawTrack = state.tracks.find((t) => t.id === nextId);
        if (!rawTrack || (state.queue.length > 0 && !state.queue.includes(nextId))) {
          try { audio.pause(); } catch {}
          state.isPlaying = false;
          updatePlayStateUI();
          syncNativeNextUp();
          return;
        }

        const prevTrackId = state.currentTrackId;
        const prevRawForRadio = prevTrackId ? state.tracks.find((t) => t.id === prevTrackId) : null;
        finalizeLoudnessMeasurement(state.currentTrackId);
        const isNowPlaying = payload.isPlaying !== false;
        state.currentTrackId = nextId;
        state.isPlaying = isNowPlaying;
        nativeAudioState.scheduledNextTrackId = '';
        if (hasOnlineSources() && typeof OnlineBridge.onTrackAdvanced === 'function') {
          OnlineBridge.onTrackAdvanced({
            prevTrackId,
            nextTrackId: nextId,
            playedSec: Math.round(Number(prevRawForRadio?.duration) || 0),
            isAutoEnded: true
          });
        }
        // Native auto-advance announces the item before AVPlayer has produced audio.
        // Use the same one-shot progress confirmation as a manual load, even on resume.
        pendingNativePlaySeq = ++loadSeq;
        pendingNativePlayTrackId = nextId;
        if (payload.fromCache) rawTrack._fromOfflineCache = true;

        if (!state.queue.length) {
          state.queue = getSortedTracks().map((t) => t.id);
          state.queueContext = { type: 'library', id: '', label: '全部曲库' };
        }
        if (state.playMode === 'shuffle' && state.queue.length > 1) {
          syncShuffleBag(nextId);
          if (state.shuffleBag[0] === nextId) {
            state.shuffleBag.shift();
          } else {
            state.shuffleBag = state.shuffleBag.filter((id) => id !== nextId);
          }
          if (state.shuffleBagPlayed[state.shuffleBagPlayed.length - 1] !== nextId) {
            state.shuffleBagPlayed.push(nextId);
            const maxPlayedKeep = Math.max(200, (state.queue || []).length * 2);
            if (state.shuffleBagPlayed.length > maxPlayedKeep) state.shuffleBagPlayed = state.shuffleBagPlayed.slice(-maxPlayedKeep);
          }
        }

        const track = getTrackDisplay(rawTrack);
        $('mini-cover').src = track.cover;
        $('mini-title').textContent = track.title;
        $('mini-artist').textContent = `${track.artist} · ${track.album}`;
        $('np-title').textContent = track.title;
        $('np-artist').textContent = `${track.artist} · ${track.album}`;
        $('np-cover-img-rounded').src = track.cover;
        $('np-cover-img-vinyl').src = track.cover;
        $('np-cover-img-disc').src = track.cover;
        syncAmbientCoverGlow(track.cover);
        updateAuroraColorsFromCover(track.cover);
        if (typeof syncMotionPosterForTrack === 'function') syncMotionPosterForTrack(rawTrack, track);

        const offset = state.lyricOffsets[nextId] || 0;
        syncLyricOffsetSliderUI(offset);
        state.parsedLyrics = parseLrcText(track.lrc, track.tlyric, track.romalrc, track.ylrc);
        renderLyricsList();
        if (hasOnlineSources() && isCloudSourceTrack(rawTrack) && (!rawTrack.lrc || !rawTrack._lrcBundleLoaded) && typeof OnlineBridge.fetchTrackLyrics === 'function') {
          OnlineBridge.fetchTrackLyrics(rawTrack).then((lrcRes) => {
            if (!lrcRes || !applyFetchedLyricsToTrack(rawTrack, lrcRes)) return;
            if (state.currentTrackId === rawTrack.id) {
              const d2 = getTrackDisplay(rawTrack);
              state.parsedLyrics = parseLrcText(d2.lrc, d2.tlyric, d2.romalrc, d2.ylrc);
              renderLyricsList();
              pushNativeLyricsToBridge();
              syncActiveLyric(true);
            }
          }).catch(() => {});
        }

        const dur = Number(payload.duration) || Number(rawTrack.duration) || 0;
        if (dur > 0) {
          nativeAudioState.duration = dur;
          $('np-time-duration').textContent = formatTime(dur);
          if (!rawTrack.duration) {
            rawTrack.duration = dur;
            if (!rawTrack.isRemote && !isCloudSourceTrack(rawTrack)) dbPut('tracks', toStorableTrackRecord(rawTrack)).catch(() => {});
          }
        }

        resetLoudnessAccumulator(nextId);
        updatePlayStateUI();
        patchLibraryActiveTrack();
        renderQueue();
        if (state.activeView === 'stats') renderStats();
        saveAppState();
        syncNativeNextUp();
      }

      let loadSeq = 0;
      let pendingNativePlaySeq = 0;
      let pendingNativePlayTrackId = '';
      let confirmedNativePlaySeq = 0;

      function confirmPendingNativeTrackPlay(trackId = '') {
        if (!pendingNativePlaySeq || confirmedNativePlaySeq === pendingNativePlaySeq) return;
        const expectedId = pendingNativePlayTrackId || state.currentTrackId;
        if (trackId && expectedId && trackId !== expectedId) return;
        confirmedNativePlaySeq = pendingNativePlaySeq;
        state.consecutivePlayFailures = 0;
        if (expectedId) {
          recordTrackPlay(expectedId);
          if (state.activeView === 'stats' && typeof renderStats === 'function') renderStats();
        }
      }

      function invalidatePendingPlaybackLoads() {
        loadSeq++;
        nativeNextUpSeq++;
        pendingNativePlaySeq = 0;
        pendingNativePlayTrackId = '';
        if (typeof failureSkipTimer !== 'undefined' && failureSkipTimer) {
          clearTimeout(failureSkipTimer);
          failureSkipTimer = null;
        }
      }

      async function loadTrack(trackId, autoPlay = true, resumeTime = 0, isAutoSkip = false) {
        const rawTrack = state.tracks.find((t) => t.id === trackId);
        if (!rawTrack) return;
        if (typeof failureSkipTimer !== 'undefined' && failureSkipTimer) {
          clearTimeout(failureSkipTimer);
          failureSkipTimer = null;
        }
        if (!isAutoSkip) {
          state.consecutivePlayFailures = 0;
        }
        pendingNativePlaySeq = 0;
        pendingNativePlayTrackId = '';
        const mySeq = ++loadSeq;

        if (!state.queue.length) {
          state.queue = getSortedTracks().map((t) => t.id);
          state.queueContext = { type: 'library', id: '', label: '全部曲库' };
        } else if (!state.queue.includes(trackId)) {
          const curIdx = state.queue.indexOf(state.currentTrackId);
          state.queue.splice(curIdx >= 0 ? curIdx + 1 : 0, 0, trackId);
        }

        state.currentTrackId = trackId;
        const track = getTrackDisplay(rawTrack);

        $('mini-cover').src = track.cover;
        $('mini-title').textContent = track.title;
        $('mini-artist').textContent = `${track.artist} · ${track.album}`;

        $('np-title').textContent = track.title;
        $('np-artist').textContent = `${track.artist} · ${track.album}`;
        $('np-cover-img-rounded').src = track.cover;
        $('np-cover-img-vinyl').src = track.cover;
        $('np-cover-img-disc').src = track.cover;
        syncAmbientCoverGlow(track.cover);
        if (typeof syncMotionPosterForTrack === 'function') syncMotionPosterForTrack(rawTrack, track);

        updateAuroraColorsFromCover(track.cover);

        const offset = state.lyricOffsets[trackId] || 0;
        syncLyricOffsetSliderUI(offset);
        state.parsedLyrics = parseLrcText(track.lrc, track.tlyric, track.romalrc, track.ylrc);
        renderLyricsList();

        // Release any previous local Blob URL cleanly when switching to a non-blob source
        const releasePrevBlobUrl = () => {
          if (state.activeObjectUrl) {
            try { URL.revokeObjectURL(state.activeObjectUrl); } catch {}
            state.activeObjectUrl = null;
          }
        };

        let playableUrl = '';
        let nativeRawUrl = '';
        if (hasOnlineSources() && isCloudSourceTrack(rawTrack) && typeof OnlineBridge.resolveTrackForPlayback === 'function') {
          releasePrevBlobUrl();
          const res = await OnlineBridge.resolveTrackForPlayback(rawTrack, track, {
            autoPlay,
            isCurrentSeq: () => mySeq === loadSeq
          });
          if (!res || !res.ok) return;
          playableUrl = res.playableUrl || '';
          nativeRawUrl = res.nativeRawUrl || '';
        } else if (rawTrack.src) {
          releasePrevBlobUrl();
          playableUrl = rawTrack.src;
          if (/^https?:\/\//i.test(rawTrack.src)) nativeRawUrl = rawTrack.src;
        } else if (rawTrack.isNativeDoc && (rawTrack.nativeUri || rawTrack.nativePath)) {
          releasePrevBlobUrl();
          nativeRawUrl = await resolveNativeRawFileUri(rawTrack.nativePath, rawTrack.nativeUri || '');
          if (mySeq !== loadSeq) return;
          playableUrl = nativeRawUrl ? window.Capacitor.convertFileSrc(nativeRawUrl) : '';
          if (!playableUrl && autoPlay) {
            showToast('未找到该音频文件，请重新选择文件夹授权');
            return;
          }
        } else {
          const resolvedFile = await resolveTrackFile(rawTrack, autoPlay);
          if (mySeq !== loadSeq) return;
          if (resolvedFile) {
            const nextObjectUrl = URL.createObjectURL(resolvedFile);
            if (mySeq !== loadSeq) {
              URL.revokeObjectURL(nextObjectUrl);
              return;
            }
            releasePrevBlobUrl();
            state.activeObjectUrl = nextObjectUrl;
            playableUrl = nextObjectUrl;
          } else if (autoPlay) {
            state.pendingRelinkTrackId = rawTrack.id;
            state.isPlaying = false;
            updatePlayStateUI();
            showToast('iOS 浏览器重启后需重新选定原文件以授权读取');
            $('relink-file-input').click();
            return;
          }
        }

        if (mySeq !== loadSeq) return;
        audio.onloadedmetadata = async () => {
          if (mySeq !== loadSeq) return;
          audio.playbackRate = state.playbackRate || 1;
          $('np-time-duration').textContent = formatTime(audio.duration);
          if (!rawTrack.duration && Number.isFinite(audio.duration)) {
            rawTrack.duration = audio.duration;
            if (!rawTrack.isRemote && !isCloudSourceTrack(rawTrack)) await dbPut('tracks', toStorableTrackRecord(rawTrack));
            patchLibraryActiveTrack();
          }
          if (resumeTime > 0 && resumeTime < audio.duration - 1) {
            audio.currentTime = resumeTime;
          }
          syncMediaSessionPosition();
          syncMediaSessionHandlers();
        };

        const useNativeBridge = hasNativeAudioBridge() && Boolean(nativeRawUrl);
        if (useNativeBridge) {
          audio.playbackRate = state.playbackRate || 1;
          audio.loadNative(nativeRawUrl, track, autoPlay, resumeTime);
          syncNativeNextUp();
        } else {
          if (playableUrl) {
            audio.src = playableUrl;
          } else {
            audio.removeAttribute('src');
          }
          audio.playbackRate = state.playbackRate || 1;
        }

        if (!useNativeBridge && !hasNativeAudioBridge() && 'mediaSession' in navigator) {
          try {
            navigator.mediaSession.metadata = new MediaMetadata({
              title: track.title,
              artist: track.artist,
              album: track.album,
              artwork: [{ src: track.cover, sizes: '512x512', type: 'image/png' }]
            });
            syncMediaSessionHandlers();
          } catch {}
        }

        audioFxRuntime.fadeOutTriggered = false;
        audioFxRuntime.sleepFadeFactor = 1;
        resetLoudnessAccumulator(trackId);
        if (!useNativeBridge) {
          if (activeWebAudioEl === rawAudio) {
            ensureAudioContext();
            applyEqNodeGains();
            applySpatialReverb();
          }
          audioFxRuntime.loudnessGain =
            state.audioFx.loudnessEnabled && Number.isFinite(state.trackLoudness[trackId])
              ? state.trackLoudness[trackId]
              : 1;
          const shouldFadeIn = Boolean(autoPlay && state.audioFx.fadeEnabled && state.audioFx.fadeSecs > 0);
          if (shouldFadeIn) {
            audioFxRuntime.crossFadeFactor = 0;
            applyMasterGain(0.01);
          } else {
            audioFxRuntime.crossFadeFactor = 1;
            applyMasterGain(0.05);
          }
        }

        if (autoPlay) {
          try {
            if (!useNativeBridge) {
              await audio.play();
              if (mySeq !== loadSeq) return;
              state.isPlaying = true;
              state.consecutivePlayFailures = 0;
              recordTrackPlay(track.id);
              if (state.audioFx.fadeEnabled && state.audioFx.fadeSecs > 0) {
                const fadeInDur = audioFxRuntime.pendingManualFade ? 0.3 : state.audioFx.fadeSecs;
                audioFxRuntime.pendingManualFade = false;
                audioFxRuntime.crossFadeFactor = 1;
                applyMasterGain(fadeInDur);
              }
            } else {
              // Defer failure-counter reset & play-count recording until native emits play/playing/timeupdate
              pendingNativePlaySeq = mySeq;
              pendingNativePlayTrackId = track.id;
              confirmedNativePlaySeq = 0;
              state.isPlaying = true;
            }
          } catch (err) {
            if (mySeq !== loadSeq) return;
            state.isPlaying = false;
            const errName = err && err.name ? err.name : '';
            if (errName !== 'NotAllowedError' && errName !== 'AbortError') {
              handlePlaybackFailure(rawTrack);
            }
          }
        } else {
          state.isPlaying = false;
        }
        if (mySeq !== loadSeq) return;

        updatePlayStateUI();
        patchLibraryActiveTrack();
        renderQueue();
        if (state.activeView === 'stats') renderStats();
        saveAppState();
      }

      async function togglePlayPause() {
        if (!state.tracks.length) {
          showToast('曲库为空，请先导入本地音乐或搜索在线歌曲');
          return;
        }
        if (!state.currentTrackId) {
          await loadTrack(state.tracks[0].id, true);
          return;
        }
        if (audio.paused) {
          try {
            await audio.play();
            state.isPlaying = true;
          } catch {
            state.isPlaying = false;
          }
        } else {
          audio.pause();
          state.isPlaying = false;
        }
        updatePlayStateUI();
        patchLibraryActiveTrack();
      }

      function shuffleArray(arr) {
        const out = [...(arr || [])];
        for (let i = out.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [out[i], out[j]] = [out[j], out[i]];
        }
        return out;
      }

      function getTrackArtistKey(trackId) {
        const raw = state.tracks.find((t) => t.id === trackId);
        if (!raw) return '';
        const disp = getTrackDisplay(raw);
        return String(disp.artist || '')
          .split(/[\/、,&，]|(?:\s+feat\.?\s+)|(?:\s+ft\.?\s+)/i)[0]
          .toLowerCase()
          .trim();
      }

      // Smart Fisher-Yates shuffle:
      // 1) Cross-cycle anti-repeat: avoids putting recently played tracks at the start of a new cycle
      // 2) Artist anti-clustering: spreads adjacent tracks by the same artist apart when alternatives exist
      function smartShuffleIds(ids, avoidLeadingIds = [], prevArtist = '') {
        const unique = [...new Set((ids || []).filter(Boolean))];
        if (unique.length <= 1) return unique;
        const out = shuffleArray(unique);

        // 1. Push recently-played tracks out of leading slots
        if (avoidLeadingIds && avoidLeadingIds.length && out.length > 2) {
          const avoidSet = new Set(avoidLeadingIds);
          const leadSlots = Math.min(avoidLeadingIds.length, Math.max(1, Math.floor(out.length / 3)));
          for (let i = 0; i < leadSlots; i++) {
            if (!avoidSet.has(out[i])) continue;
            // Pick a random non-avoid candidate from the back half
            const startSearch = Math.max(leadSlots, Math.floor(out.length / 2));
            let swapIdx = -1;
            for (let k = startSearch; k < out.length; k++) {
              if (!avoidSet.has(out[k])) { swapIdx = k; break; }
            }
            if (swapIdx === -1) {
              for (let k = leadSlots; k < startSearch; k++) {
                if (!avoidSet.has(out[k])) { swapIdx = k; break; }
              }
            }
            if (swapIdx > i) {
              [out[i], out[swapIdx]] = [out[swapIdx], out[i]];
            }
          }
        }

        // 2. Break up consecutive tracks by the exact same primary artist
        if (out.length >= 3) {
          const artistCache = new Map();
          const artistOf = (id) => {
            if (!artistCache.has(id)) artistCache.set(id, getTrackArtistKey(id));
            return artistCache.get(id);
          };
          const normPrev = String(prevArtist || '').toLowerCase().trim();
          if (normPrev && normPrev !== '未知歌手' && artistOf(out[0]) === normPrev) {
            const alt = out.findIndex((id, idx) => idx > 0 && artistOf(id) !== normPrev);
            if (alt > 0) [out[0], out[alt]] = [out[alt], out[0]];
          }
          for (let i = 1; i < out.length - 1; i++) {
            const prevA = artistOf(out[i - 1]);
            const curA = artistOf(out[i]);
            if (!curA || curA === '未知歌手' || curA !== prevA) continue;
            for (let j = i + 1; j < out.length; j++) {
              if (artistOf(out[j]) !== prevA) {
                [out[i], out[j]] = [out[j], out[i]];
                break;
              }
            }
          }
        }
        return out;
      }

      function refillShuffleBag(currentId = state.currentTrackId) {
        const q = (state.queue || []).filter(Boolean);
        if (q.length <= 1) {
          state.shuffleBag = [];
          return;
        }
        const recentCount = Math.min(3, Math.max(1, Math.floor(q.length / 3)));
        const recent = (state.shuffleBagPlayed || []).slice(-recentCount);
        if (currentId && !recent.includes(currentId)) recent.push(currentId);
        const prevArtist = currentId ? getTrackArtistKey(currentId) : '';
        const candidates = q.filter((id) => id !== currentId);
        const fresh = smartShuffleIds(candidates, recent, prevArtist);
        // After a full cycle, keep currentId in history and make sure it can re-enter after the rest
        state.shuffleBag = currentId && q.includes(currentId) ? [...fresh, currentId] : fresh;
        // Trim played history to avoid unbounded growth while preserving playPrev()
        const keep = Math.max(120, q.length);
        if (state.shuffleBagPlayed.length > keep) {
          state.shuffleBagPlayed = state.shuffleBagPlayed.slice(-keep);
        }
      }

      // Incremental set-based shuffle bag sync:
      // Adding or removing tracks from queue NEVER nukes your shuffle cycle or played history!
      function syncShuffleBag(currentId = state.currentTrackId) {
        const q = (state.queue || []).filter(Boolean);
        const qSet = new Set(q);

        // 1. Prune removed tracks & deduplicate
        const seenBag = new Set();
        state.shuffleBag = (state.shuffleBag || []).filter((id) => {
          if (!qSet.has(id) || seenBag.has(id)) return false;
          seenBag.add(id);
          return true;
        });
        state.shuffleBagPlayed = (state.shuffleBagPlayed || []).filter((id) => qSet.has(id));

        // 2. Ensure currentId is tracked as played (not sitting at front of upcoming bag)
        if (currentId && qSet.has(currentId)) {
          if (state.shuffleBag.length > 0 && state.shuffleBag[0] === currentId) {
            state.shuffleBag.shift();
            seenBag.delete(currentId);
          }
          if (!state.shuffleBagPlayed.length) {
            state.shuffleBagPlayed = [currentId];
          }
        }

        // 3. Find tracks in queue that are neither in upcoming bag nor in played history
        const playedSet = new Set(state.shuffleBagPlayed);
        const missing = q.filter((id) => id !== currentId && !seenBag.has(id) && !playedSet.has(id));
        if (missing.length) {
          if (!state.shuffleBag.length && state.shuffleBagPlayed.length <= 1) {
            // Fresh initialization of shuffle bag
            const prevArtist = currentId ? getTrackArtistKey(currentId) : '';
            state.shuffleBag = smartShuffleIds(missing, currentId ? [currentId] : [], prevArtist);
          } else {
            // Incrementally weave newly added tracks into random positions after the immediate next track
            // (preserves Gapless preloaded next track & any user-pinned Play Next track at index 0)
            const shuffledMissing = shuffleArray(missing);
            for (const id of shuffledMissing) {
              const pos = state.shuffleBag.length > 0
                ? 1 + Math.floor(Math.random() * state.shuffleBag.length)
                : 0;
              state.shuffleBag.splice(pos, 0, id);
            }
          }
        }
        state.shuffleBagSignature = q.join(',');
      }

      function seekShuffleOrder(trackId, order = getEffectiveQueueOrder()) {
        const index = order.indexOf(trackId);
        if (index < 0) return;
        state.shuffleBagPlayed = order.slice(0, index + 1);
        state.shuffleBag = order.slice(index + 1);
        state.shuffleBagSignature = state.queue.join(',');
      }

      function setPlaybackQueue(ids, context = null, options = {}) {
        const cleanIds = [...new Set((ids || []).filter(Boolean))];
        // Selecting a row of the same playlist should not start a new shuffle cycle.
        if (options.currentId && !options.startShuffled && !options.playMode &&
            state.playMode === 'shuffle' && context?.type === 'playlist' && context.id &&
            state.queueContext?.type === 'playlist' && state.queueContext.id === context.id &&
            cleanIds.length === state.queue.length && cleanIds.includes(options.currentId)) {
          const members = new Set(state.queue);
          if (cleanIds.every(id => members.has(id))) {
            seekShuffleOrder(options.currentId);
            state.queue = cleanIds;
            state.shuffleBagSignature = cleanIds.join(',');
            state.queueContext.label = context.label || '';
            return options.currentId;
          }
        }
        state.queue = cleanIds;
        if (context && typeof context === 'object') {
          state.queueContext = {
            type: context.type || 'custom',
            id: context.id || '',
            label: context.label || ''
          };
        }
        state.shuffleBagSignature = cleanIds.join(',');

        if (options.startShuffled) {
          const shuffled = smartShuffleIds(cleanIds);
          state.playMode = 'shuffle';
          // Keep original playlist order in state.queue (so switching back to loop restores order!),
          // and put the smart-shuffled sequence directly into shuffleBag (ZERO double-shuffling!)
          const firstId = shuffled[0] || null;
          state.shuffleBagPlayed = firstId ? [firstId] : [];
          state.shuffleBag = shuffled.slice(1);
          updatePlayModeButton();
          if (hasOnlineSources() && typeof OnlineBridge.onPlaybackQueueChanged === 'function') {
            OnlineBridge.onPlaybackQueueChanged(state.queueContext, state.queue);
          }
          return firstId;
        }

        if (options.playMode) {
          state.playMode = options.playMode;
        }
        const curId = options.currentId || null;
        if (state.playMode === 'shuffle') {
          const prevArtist = curId ? getTrackArtistKey(curId) : '';
          state.shuffleBagPlayed = curId ? [curId] : [];
          state.shuffleBag = smartShuffleIds(cleanIds.filter((id) => id !== curId), curId ? [curId] : [], prevArtist);
        } else {
          state.shuffleBag = [];
          state.shuffleBagPlayed = curId ? [curId] : [];
        }
        updatePlayModeButton();
        if (hasOnlineSources() && typeof OnlineBridge.onPlaybackQueueChanged === 'function') {
          OnlineBridge.onPlaybackQueueChanged(state.queueContext, state.queue);
        }
        return curId || cleanIds[0] || null;
      }

      function refreshLibraryQueueIfAppropriate() {
        const sortedIds = getSortedTracks().map((t) => t.id);
        const ctxType = state.queueContext?.type || 'library';
        if (!state.queue.length || ctxType === 'library') {
          state.queue = sortedIds;
          state.queueContext = { type: 'library', id: '', label: '全部曲库' };
          if (state.playMode === 'shuffle') {
            syncShuffleBag(state.currentTrackId);
          }
        } else {
          // User is playing a playlist / album / artist / cloud queue: preserve it!
          const validSet = new Set(state.tracks.map((t) => t.id));
          state.queue = state.queue.filter((id) => validSet.has(id));
          if (state.playMode === 'shuffle') {
            syncShuffleBag(state.currentTrackId);
          }
        }
      }

      // Native gapless playback can preload the next cycle before the last row finishes.
      function completedShuffleOrder() {
        const count = state.queue.length;
        if (!count || state.shuffleBag.length !== count ||
            state.shuffleBag[count - 1] !== state.currentTrackId) return null;
        const cycle = state.shuffleBagPlayed.slice(-count);
        return cycle[count - 1] === state.currentTrackId && new Set(cycle).size === count ? cycle : null;
      }

      // Returns queue IDs in actual upcoming playback order (WYSIWYG in Queue Drawer)
      function getEffectiveQueueOrder() {
        if (state.playMode !== 'shuffle' || state.queue.length <= 1) {
          return [...state.queue];
        }
        syncShuffleBag(state.currentTrackId);
        const qSet = new Set(state.queue);
        const curId = state.currentTrackId && qSet.has(state.currentTrackId) ? state.currentTrackId : null;
        const result = [];
        const seen = new Set();
        const add = (id) => {
          if (id && qSet.has(id) && !seen.has(id)) {
            seen.add(id);
            result.push(id);
          }
        };
        const finished = completedShuffleOrder();
        if (finished) return finished;
        // Only show played tracks that are NOT already scheduled in the upcoming shuffleBag
        // (guarantees every upcoming track—including Cycle 2 & Play Next—appears right after curId!)
        const upcomingSet = new Set((state.shuffleBag || []).filter((id) => id !== curId && qSet.has(id)));
        const played = (state.shuffleBagPlayed || []).filter((id) => id !== curId && qSet.has(id) && !upcomingSet.has(id));
        const uniquePlayed = [];
        const seenP = new Set();
        for (let i = played.length - 1; i >= 0; i--) {
          if (!seenP.has(played[i])) {
            seenP.add(played[i]);
            uniquePlayed.unshift(played[i]);
          }
        }
        for (const id of uniquePlayed) add(id);
        if (curId) add(curId);
        for (const id of (state.shuffleBag || [])) add(id);
        for (const id of state.queue) add(id);
        return result;
      }

      let failureSkipTimer = null;
      function handlePlaybackFailure(rawTrack, customMsg = '') {
        if (hasOnlineSources() && typeof OnlineBridge.tryRecoverPlaybackFailure === 'function' && OnlineBridge.tryRecoverPlaybackFailure(rawTrack)) {
          return;
        }
        const failSeq = loadSeq;
        pendingNativePlaySeq = 0;
        pendingNativePlayTrackId = '';
        const title = rawTrack ? getTrackDisplay(rawTrack).title : '当前曲目';
        state.isPlaying = false;
        updatePlayStateUI();
        state.consecutivePlayFailures = (state.consecutivePlayFailures || 0) + 1;
        if (state.consecutivePlayFailures >= 3) {
          if (failureSkipTimer) {
            clearTimeout(failureSkipTimer);
            failureSkipTimer = null;
          }
          showToast(customMsg || `连续 ${state.consecutivePlayFailures} 首无法播放（${title}），已停止自动跳过`);
          return;
        }
        showToast(`无法播放：${title}，已自动跳过`);
        if (state.queue.length > 1) {
          clearTimeout(failureSkipTimer);
          failureSkipTimer = setTimeout(() => {
            failureSkipTimer = null;
            if (failSeq !== loadSeq) return;
            playNext(false, true);
          }, 360);
        }
      }

      async function quickManualFadeOutIfNeeded() {
        if (!hasNativeAudioBridge() && state.audioFx.fadeEnabled && state.audioFx.fadeSecs > 0 && state.isPlaying) {
          audioFxRuntime.pendingManualFade = true;
          audioFxRuntime.crossFadeFactor = 0;
          applyMasterGain(0.28);
          await new Promise((r) => setTimeout(r, 290));
        }
      }

      async function playNext(manual = true, isAutoSkip = false) {
        if (!state.queue.length) return;
        const prevTrackId = state.currentTrackId;
        const prevPlayedSec = Math.round(Number(audio.currentTime) || 0);
        finalizeLoudnessMeasurement(state.currentTrackId);
        if (!manual && state.playMode === 'one') {
          try {
            audio.currentTime = 0;
            await audio.play();
            state.isPlaying = true;
            recordTrackPlay(state.currentTrackId);
            updatePlayStateUI();
            if (state.activeView === 'stats') renderStats();
            saveAppState();
          } catch {
            state.isPlaying = false;
            updatePlayStateUI();
          }
          return;
        }
        if (manual) await quickManualFadeOutIfNeeded();
        if (state.playMode === 'shuffle' && state.queue.length > 1) {
          syncShuffleBag(state.currentTrackId);
          if (!state.shuffleBag.length) {
            refillShuffleBag(state.currentTrackId);
          }
          const pick = state.shuffleBag.shift();
          if (pick) {
            if (state.shuffleBagPlayed[state.shuffleBagPlayed.length - 1] !== pick) {
              state.shuffleBagPlayed.push(pick);
              const maxPlayedKeep = Math.max(200, (state.queue || []).length * 2);
              if (state.shuffleBagPlayed.length > maxPlayedKeep) {
                state.shuffleBagPlayed = state.shuffleBagPlayed.slice(-maxPlayedKeep);
              }
            }
            await loadTrack(pick, true, 0, isAutoSkip);
            if (hasOnlineSources() && typeof OnlineBridge.onTrackAdvanced === 'function') {
              OnlineBridge.onTrackAdvanced({
                prevTrackId,
                nextTrackId: pick,
                playedSec: prevPlayedSec,
                isAutoEnded: !manual,
                isAutoSkip
              });
            }
            saveAppState();
            return;
          }
        }
        let radioReplenished = false;
        let curIdx = state.queue.indexOf(state.currentTrackId);
        if (
          hasOnlineSources() &&
          state.queueContext?.type === 'kugou-radio' &&
          curIdx >= state.queue.length - 1 &&
          typeof OnlineBridge.ensureRadioNextReady === 'function'
        ) {
          radioReplenished = await OnlineBridge.ensureRadioNextReady(prevTrackId, prevPlayedSec, !manual);
          curIdx = state.queue.indexOf(state.currentTrackId);
        }
        const nextIdx = curIdx >= 0 ? (curIdx + 1) % state.queue.length : 0;
        const nextId = state.queue[nextIdx];
        await loadTrack(nextId, true, 0, isAutoSkip);
        if (!radioReplenished && hasOnlineSources() && typeof OnlineBridge.onTrackAdvanced === 'function') {
          OnlineBridge.onTrackAdvanced({
            prevTrackId,
            nextTrackId: nextId,
            playedSec: prevPlayedSec,
            isAutoEnded: !manual,
            isAutoSkip
          });
        }
        saveAppState();
      }

      async function playPrev() {
        if (!state.queue.length) return;
        if ((audio.currentTime || 0) > 4) {
          audio.currentTime = 0;
          return;
        }
        await quickManualFadeOutIfNeeded();
        if (state.playMode === 'shuffle' && state.queue.length > 1) {
          syncShuffleBag(state.currentTrackId);
          // Going back cancels the preload, so Next returns to this same last row.
          if (completedShuffleOrder()) state.shuffleBag = [];
          // Pop current track back onto front of shuffleBag so clicking Next returns to it
          while (state.shuffleBagPlayed.length > 1) {
            const cur = state.shuffleBagPlayed.pop();
            if (cur && state.queue.includes(cur)) {
              state.shuffleBag = [cur, ...state.shuffleBag.filter((id) => id !== cur)];
            }
            const prevId = state.shuffleBagPlayed[state.shuffleBagPlayed.length - 1];
            if (prevId && prevId !== state.currentTrackId && state.queue.includes(prevId)) {
              await loadTrack(prevId, true);
              saveAppState();
              return;
            }
          }
          // At the very start of shuffle history: pull from the tail of shuffleBag so Prev always works
          if (state.shuffleBag.length) {
            const cur = state.currentTrackId;
            if (cur && state.queue.includes(cur)) {
              state.shuffleBag = [cur, ...state.shuffleBag.filter((id) => id !== cur)];
            }
            const tailId = state.shuffleBag.pop();
            if (tailId) {
              state.shuffleBagPlayed = [tailId];
              await loadTrack(tailId, true);
              saveAppState();
              return;
            }
          }
        }
        const curIdx = state.queue.indexOf(state.currentTrackId);
        const prevIdx = curIdx > 0 ? curIdx - 1 : state.queue.length - 1;
        await loadTrack(state.queue[prevIdx], true);
        saveAppState();
      }

      function updatePlayModeButton() {
        if (typeof syncNativeNextUp === 'function') syncNativeNextUp();
        const btn = $('btn-np-mode');
        if (state.playMode === 'loop') {
          btn.title = '列表循环';
          btn.innerHTML = `<svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"/></svg>`;
        } else if (state.playMode === 'one') {
          btn.title = '单曲循环';
          btn.innerHTML = `<svg class="w-5 h-5 text-sky-300" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"/><text x="12" y="15" text-anchor="middle" font-size="8" fill="currentColor" stroke="none" font-weight="700">1</text></svg>`;
        } else {
          btn.title = '随机循环';
          btn.innerHTML = `<svg class="w-5 h-5 text-amber-300" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M16 3h5v5M4 20L21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/></svg>`;
        }
      }

      // =========================================================================
      // 4-TAB DOCK & NATIVE iOS UITabBar LIQUID GLASS DOCK BRIDGE
      // =========================================================================
      let lastDockWasHidden = false;
      let lastDockProgressTarget = 'mini';
      function syncNativeDockState() {
        enforceNativeBridgeVisibility();
        const npOpen = !nowPlayingModal.classList.contains('translate-y-full');
        const eqModal = $('eq-fullscreen-modal');
        const eqOpen = Boolean(eqModal && !eqModal.classList.contains('translate-y-full'));
        const backdropOpen = !modalBackdrop.classList.contains('pointer-events-none');
        const isMainTab = ['library', 'playlists', 'stats', 'diy'].includes(state.activeView);
        const canvasImmersive =
          state.activeView === 'library' &&
          (state.libViewMode === 'canvas' || state.libViewMode === 'coverflow') &&
          !state.multiSelectMode &&
          !state.libCustomEditing;
        document.documentElement.classList.toggle('canvas-immersive', canvasImmersive);
        const isLandscapeSideDock = window.innerWidth > window.innerHeight && window.innerHeight <= 520;
        const anyMultiSelect = Boolean(state.multiSelectMode || state.plMultiSelectMode);
        document.documentElement.classList.toggle('multiselect-active', anyMultiSelect);
        const hidden = npOpen || eqOpen || backdropOpen || !isMainTab || canvasImmersive || anyMultiSelect;
        // Whenever returning from any modal/overlay/detail view to a main tab, always expand Dock cleanly
        if (lastDockWasHidden && !hidden) {
          state.dockCollapsed = false;
        }
        lastDockWasHidden = hidden;
        const canCollapse = isMainTab && !hidden && !state.multiSelectMode && !state.libCustomEditing;
        const collapsed = Boolean(state.dockCollapsed && canCollapse);
        document.documentElement.classList.toggle('dock-hidden', hidden);
        document.documentElement.classList.toggle('dock-collapsed', collapsed);

        // Paused audio won't send another timeupdate when a hidden progress indicator returns.
        const progressTarget = anyMultiSelect ? 'hidden'
          : canvasImmersive ? state.libViewMode
          : isLandscapeSideDock && collapsed ? 'ring' : 'mini';
        if (progressTarget !== lastDockProgressTarget) {
          lastDockProgressTarget = progressTarget;
          if (!anyMultiSelect && !npOpen && !state.isSeeking) {
            window.__fengSyncProgressVisualNow?.();
          }
        }
        const activeDockTab = ['library', 'playlists', 'stats', 'diy'].includes(state.activeView) ? state.activeView : 'library';
        document.querySelectorAll('#bottom-tab-dock .dock-nav-btn').forEach((btn) => {
          btn.classList.toggle('is-active-tab', btn.dataset.nav === activeDockTab);
        });
        const webDock = $('bottom-tab-dock');
        if (webDock) {
          // In mobile landscape, show right-side icon-only liquid glass Dock globally (even on iOS); in portrait, defer to native iOS UITabBar
          const hideWebDock = hidden || (hasNativeDockBridge() && !isLandscapeSideDock);
          webDock.classList.toggle('hidden', hideWebDock);
        }
        const hideStatusBar = Boolean(canvasImmersive && !npOpen && !eqOpen);
        const dockIpcSig = `${state.activeView}|${hidden || isLandscapeSideDock}|${collapsed}|${hideStatusBar}`;
        if (dockIpcSig === syncNativeDockState._lastIpcSig) return;
        syncNativeDockState._lastIpcSig = dockIpcSig;
        if (window.FengAndroidBridge && typeof window.FengAndroidBridge.setStatusBarHidden === 'function') {
          try { window.FengAndroidBridge.setStatusBarHidden(hideStatusBar); } catch {}
        }
        if (!hasNativeDockBridge()) return;
        try {
          window.webkit.messageHandlers.fengDock.postMessage({
            action: 'state',
            tab: state.activeView,
            hidden: hidden || isLandscapeSideDock,
            collapsed,
            hideStatusBar
          });
        } catch {}
      }

      function syncCollapsibleHeaders() {
        const libView = $('view-library');
        if (libView) {
          const activeLibScroll =
            state.libTab === 'albums' ? $('albums-grid') :
            state.libTab === 'artists' ? $('artists-grid') :
            $('library-list-container');
          const allowCollapse = !state.multiSelectMode && !state.libCustomEditing && state.libViewMode !== 'canvas' && state.libViewMode !== 'coverflow';
          const st = activeLibScroll ? activeLibScroll.scrollTop : 0;
          libView.classList.toggle('is-scrolled', allowCollapse && st > 44);
        }
        const plView = $('view-playlists');
        if (plView) {
          const plGrid = $('playlists-grid');
          plView.classList.toggle('is-scrolled', Boolean(plGrid && plGrid.scrollTop > 44));
        }
        const plDetailView = $('view-playlist-detail');
        if (plDetailView) {
          const plList = $('playlist-detail-tracks');
          const allowPlCollapse = !state.plMultiSelectMode && !state.plCustomEditing;
          plDetailView.classList.toggle('is-scrolled', allowPlCollapse && Boolean(plList && plList.scrollTop > 44));
        }
        const statsView = $('view-stats');
        if (statsView) {
          const stScroll = $('stats-scroll-container');
          statsView.classList.toggle('is-scrolled', Boolean(stScroll && stScroll.scrollTop > 44));
        }
        const diyView = $('view-diy');
        if (diyView) {
          const diyScroll = $('diy-scroll-container');
          diyView.classList.toggle('is-scrolled', Boolean(diyScroll && diyScroll.scrollTop > 44));
        }
        const bkView = $('view-backup');
        if (bkView) {
          const bkScroll = $('backup-scroll-container');
          bkView.classList.toggle('is-scrolled', Boolean(bkScroll && bkScroll.scrollTop > 44));
        }
      }

      window.__fengSwitchTab = (tabName) => {
        triggerHaptic(6);
        const wasCollapsed = Boolean(state.dockCollapsed);
        if (wasCollapsed) {
          state.dockCollapsed = false;
        }
        closeAllBottomSheets(true);
        closeNowPlaying();
        if (tabName === state.activeView) {
          syncNativeDockState();
          syncCollapsibleHeaders();
          return;
        }
        switchView(tabName);
      };

      function setLibraryTab(tabName) {
        state.libTab = tabName || 'songs';
        if (state.cfTab !== 'playlists' && ['songs', 'albums', 'artists'].includes(state.libTab)) {
          state.cfTab = state.libTab;
        }
        const compactLibTitle = $('lib-compact-title');
        if (compactLibTitle) {
          compactLibTitle.textContent = state.libTab === 'albums' ? '专辑' : state.libTab === 'artists' ? '歌手' : '曲库';
        }
        if (state.multiSelectMode) {
          exitMultiSelectMode(false);
        }
        if (state.libCustomEditing) {
          state.libCustomEditing = false;
        }
        state.dockCollapsed = false;
        syncNativeDockState();
        document.querySelectorAll('.lib-tab-btn').forEach((btn) => {
          const active = btn.dataset.libTab === state.libTab;
          btn.classList.toggle('bg-white', active);
          btn.classList.toggle('text-zinc-950', active);
          btn.classList.toggle('text-white/75', !active);
          btn.classList.toggle('hover:text-white', !active);
        });

        const sortBtn = $('btn-lib-sort');
        if (sortBtn) sortBtn.classList.remove('hidden');
        const msBtn = $('btn-lib-multiselect');
        if (msBtn) msBtn.classList.remove('hidden');
        const isCanvas = state.libViewMode === 'canvas' && !state.multiSelectMode && !state.libCustomEditing;
        const isCoverFlow = state.libViewMode === 'coverflow' && !state.multiSelectMode && !state.libCustomEditing;
        const isImmersive = isCanvas || isCoverFlow;
        if (hasOnlineSources() && typeof OnlineBridge.syncAggregateSearchVisibility === 'function') {
          OnlineBridge.syncAggregateSearchVisibility(isImmersive);
        }
        const canvasEl = $('lib-canvas');
        if (canvasEl) canvasEl.classList.toggle('hidden', !isCanvas);
        const cfEl = $('lib-coverflow');
        if (cfEl) cfEl.classList.toggle('hidden', !isCoverFlow);
        $('library-list-container').classList.toggle('hidden', isImmersive || state.libTab !== 'songs');
        $('albums-grid').classList.toggle('hidden', isImmersive || state.libTab !== 'albums');
        $('artists-grid').classList.toggle('hidden', isImmersive || state.libTab !== 'artists');

        syncSortButtonsUI();
        syncMultiSelectBar();
        if (isCanvas) {
          if (typeof stopCoverFlowAnim === 'function') stopCoverFlowAnim();
          if (typeof pruneOffscreenLibraryList === 'function') pruneOffscreenLibraryList();
          renderCanvas();
        } else if (isCoverFlow) {
          stopCanvasInertia();
          if (typeof pruneOffscreenLibraryList === 'function') pruneOffscreenLibraryList();
          if (typeof renderCoverFlow === 'function') renderCoverFlow();
        } else {
          stopCanvasInertia();
          if (typeof stopCoverFlowAnim === 'function') stopCoverFlowAnim();
          if (state.libTab === 'songs') renderLibrary();
          else if (state.libTab === 'albums') {
            if (typeof pruneOffscreenLibraryList === 'function') pruneOffscreenLibraryList();
            renderAlbums();
          } else if (state.libTab === 'artists') {
            if (typeof pruneOffscreenLibraryList === 'function') pruneOffscreenLibraryList();
            renderArtists();
          }
        }
        syncNativeDockState();
        syncCollapsibleHeaders();
        requestAnimationFrame(syncCollapsibleHeaders);
        if (typeof window.__fengSyncProgressVisualNow === 'function') window.__fengSyncProgressVisualNow();
      }

      function enforceSingleVisibleView(viewName) {
        document.querySelectorAll('.app-view').forEach((v) => {
          const shouldShow = v.id === `view-${viewName}`;
          v.classList.toggle('hidden', !shouldShow);
        });
      }

      function switchView(viewName, isBackNav = false) {
        const prevView = state.activeView;
        if (!isBackNav && prevView && prevView !== viewName) {
          if (!Array.isArray(state.viewHistory)) state.viewHistory = [];
          if (state.viewHistory[state.viewHistory.length - 1] !== prevView) {
            state.viewHistory.push(prevView);
            if (state.viewHistory.length > 20) state.viewHistory.shift();
          }
        }
        if (viewName === 'group-detail' && state.activeView !== 'group-detail') {
          state.groupReturnView = state.activeView || 'library';
        }
        if (viewName !== 'library') {
          if (typeof closeLibraryTopLeftFan === 'function') closeLibraryTopLeftFan();
          if (typeof stopCanvasInertia === 'function') stopCanvasInertia();
          if (typeof stopSpineDotLoop === 'function') stopSpineDotLoop();
          if (typeof stopCoverFlowAnim === 'function') stopCoverFlowAnim();
          if (typeof closeCoverFlowSearch === 'function') closeCoverFlowSearch();
          if (typeof pruneOffscreenLibraryList === 'function') pruneOffscreenLibraryList();
          if (state.multiSelectMode) exitMultiSelectMode(false);
        }
        // Reclaim oversized off-view DOM lists so WKWebView memory stays flat across long sessions
        if (prevView === 'search' && viewName !== 'search') {
          const sr = $('search-results-container');
          if (sr && sr.childElementCount > 40) sr.innerHTML = '';
        }
        if (prevView === 'group-detail' && viewName !== 'group-detail') {
          const gd = $('group-detail-list');
          if (gd && gd.childElementCount > 80) {
            gd.innerHTML = '';
            gd.dataset.pruned = '1';
          }
        }
        if (prevView === 'playlist-detail' && viewName !== 'playlist-detail') {
          const pd = $('playlist-detail-tracks');
          if (pd && pd.childElementCount > 120) {
            pd.innerHTML = '';
            pd.dataset.pruned = '1';
          }
        }
        if (viewName !== 'library' && state.libCustomEditing) {
          state.libCustomEditing = false;
          syncMultiSelectBar();
        }
        if (viewName !== 'playlist-detail' && state.plMultiSelectMode) {
          exitPlaylistMultiSelectMode(false);
        }
        state.activeView = viewName;
        state.dockCollapsed = false;

        enforceSingleVisibleView(viewName);

        document.querySelectorAll('.dock-nav-btn').forEach((btn) => {
          const active = btn.dataset.nav === viewName;
          btn.classList.toggle('is-active-tab', active);
          btn.classList.toggle('bg-white/15', active);
          btn.classList.toggle('text-white', active);
          btn.classList.toggle('text-white/65', !active);
        });

        if (viewName === 'library') {
          setLibraryTab(state.libTab || 'songs');
        } else if (viewName === 'playlists') {
          if (state.plMultiSelectMode) exitPlaylistMultiSelectMode(false);
          renderPlaylists();
        } else if (viewName === 'stats') {
          renderStats();
        } else if (viewName === 'diy') {
          if (typeof applyAudioFxUI === 'function') applyAudioFxUI();
        } else if (viewName === 'search') {
          renderSearchResults($('search-input').value);
          setTimeout(() => $('search-input').focus(), 80);
        } else if (viewName === 'group-detail') {
          const gd = $('group-detail-list');
          if (gd && gd.dataset.pruned === '1' && !gd.childElementCount && state.activeGroup && typeof openGroupDetail === 'function') {
            gd.dataset.pruned = '';
            openGroupDetail(state.activeGroup.type, state.activeGroup.name);
            return;
          }
        } else if (viewName === 'playlist-detail') {
          const pd = $('playlist-detail-tracks');
          if (pd && pd.dataset.pruned === '1' && !pd.childElementCount && state.activePlaylistId && typeof openPlaylistDetail === 'function') {
            pd.dataset.pruned = '';
            openPlaylistDetail(state.activePlaylistId);
            return;
          }
        }
        syncCollapsibleHeaders();
        requestAnimationFrame(syncCollapsibleHeaders);
        syncNativeDockState();
        if (typeof window.__fengSyncProgressVisualNow === 'function') window.__fengSyncProgressVisualNow();
      }

      function hasOpenSheetOrModal() {
        return Boolean(modalBackdrop && !modalBackdrop.classList.contains('pointer-events-none'));
      }

      function isNowPlayingOpen() {
        return Boolean(nowPlayingModal && !nowPlayingModal.classList.contains('translate-y-full'));
      }

      function canNavigateBack() {
        if (hasOpenSheetOrModal()) return true;
        const libFan = $('lib-tl-fan');
        if (libFan && libFan.classList.contains('is-open')) return true;
        if (isNowPlayingOpen()) return true;
        if (state.multiSelectMode || state.plMultiSelectMode) return true;
        if (state.activeView === 'library' && state.libViewMode === 'canvas' && state.canvasPlaylistId) return true;
        if (state.activeView === 'library' && state.libViewMode === 'coverflow') {
          if (typeof cfState !== 'undefined' && (cfState.ribbonInspecting || cfState.groupFlipOpen)) return true;
          const cfSearch = $('cf-search-capsule');
          if ((cfSearch && cfSearch.classList.contains('is-open')) || state.cfPlaylistId) return true;
          return false;
        }
        if (state.activeView && state.activeView !== 'library') return true;
        return false;
      }

      function performBackNavigation() {
        if (hasOpenSheetOrModal()) {
          closeAllBottomSheets();
          return true;
        }
        const libFan = $('lib-tl-fan');
        if (libFan && libFan.classList.contains('is-open')) {
          if (typeof closeLibraryTopLeftFan === 'function') closeLibraryTopLeftFan();
          return true;
        }
        if (isNowPlayingOpen()) {
          closeNowPlaying();
          return true;
        }
        if (state.multiSelectMode) {
          exitMultiSelectMode(true);
          return true;
        }
        if (state.plMultiSelectMode) {
          exitPlaylistMultiSelectMode(true);
          return true;
        }
        if (state.activeView === 'library' && state.libViewMode === 'canvas' && state.canvasPlaylistId) {
          state.canvasPlaylistId = null;
          if (typeof canvas2D !== 'undefined') canvas2D.lastSig = '';
          renderCanvas();
          return true;
        }
        if (state.activeView === 'library' && state.libViewMode === 'coverflow') {
          if (typeof cfState !== 'undefined' && cfState.groupFlipOpen && typeof closeCoverFlowGroupFlip === 'function') {
            closeCoverFlowGroupFlip(false);
            return true;
          }
          if (typeof cfState !== 'undefined' && cfState.ribbonInspecting && typeof closeRibbonInspect === 'function') {
            closeRibbonInspect();
            return true;
          }
          const cfSearch = $('cf-search-capsule');
          if (cfSearch && cfSearch.classList.contains('is-open')) {
            if (typeof closeCoverFlowSearch === 'function') closeCoverFlowSearch();
            return true;
          }
          if (state.cfPlaylistId) {
            state.cfPlaylistId = null;
            if (typeof cfState !== 'undefined') cfState.lastSig = '';
            if (typeof renderCoverFlow === 'function') renderCoverFlow();
            return true;
          }
          return false;
        }
        const cur = state.activeView || 'library';
        if (cur === 'playlist-detail') {
          switchView('playlists', true);
          return true;
        }
        if (cur === 'group-detail') {
          switchView(state.groupReturnView || 'library', true);
          return true;
        }
        if (cur === 'search') {
          switchView(state.searchReturnView || 'library', true);
          return true;
        }
        if (hasOnlineSources() && typeof OnlineBridge.handleBackNavigation === 'function' && OnlineBridge.handleBackNavigation(cur)) {
          return true;
        }
        if (cur === 'backup') {
          switchView('diy', true);
          return true;
        }
        if (cur !== 'library') {
          const hist = Array.isArray(state.viewHistory) ? state.viewHistory : [];
          let target = 'library';
          while (hist.length) {
            const popped = hist.pop();
            if (popped && popped !== cur) { target = popped; break; }
          }
          switchView(target, true);
          return true;
        }
        return false;
      }

      window.__fengHandleBackGesture = () => performBackNavigation();

      function initGlobalBackGesture() {
        if (document._fengBackGestureBound) return;
        document._fengBackGestureBound = true;

        let pill = $('edge-back-indicator');
        if (!pill) {
          pill = document.createElement('div');
          pill.id = 'edge-back-indicator';
          pill.setAttribute('aria-hidden', 'true');
          pill.innerHTML = `<svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><path stroke-linecap="round" stroke-linejoin="round" d="M15 19l-7-7 7-7"/></svg>`;
          document.body.appendChild(pill);
        }

        let tracking = false;
        let locked = false;
        let startX = 0;
        let startY = 0;
        let startTs = 0;
        let lastDx = 0;
        let wasReady = false;
        const EDGE_ZONE = 42;
        const TRIGGER_DX = 68;

        const hidePill = () => {
          pill.style.transition = 'transform 0.2s ease, opacity 0.2s ease';
          pill.style.opacity = '0';
          pill.style.transform = 'translate3d(-48px, -50%, 0) scale(0.82)';
          pill.classList.remove('is-ready');
        };

        document.addEventListener('touchstart', (e) => {
          if (!e.touches || e.touches.length !== 1) { tracking = false; return; }
          const t = e.touches[0];
          if (t.clientX > EDGE_ZONE) { tracking = false; return; }
          const tag = (e.target && e.target.tagName || '').toLowerCase();
          if (tag === 'input' && e.target.type === 'range') { tracking = false; return; }
          if (!canNavigateBack()) { tracking = false; return; }
          tracking = true;
          locked = false;
          wasReady = false;
          startX = t.clientX;
          startY = t.clientY;
          startTs = Date.now();
          lastDx = 0;
        }, { passive: true });

        document.addEventListener('touchmove', (e) => {
          if (!tracking || !e.touches || e.touches.length !== 1) return;
          const t = e.touches[0];
          const dx = t.clientX - startX;
          const dy = t.clientY - startY;
          if (!locked) {
            if (Math.abs(dy) > 16 && Math.abs(dy) > Math.abs(dx)) {
              tracking = false;
              hidePill();
              return;
            }
            if (dx > 12 && dx > Math.abs(dy) * 1.25) {
              locked = true;
            } else {
              return;
            }
          }
          lastDx = Math.max(0, dx);
          const progress = Math.min(1, lastDx / TRIGGER_DX);
          const clampedY = Math.max(84, Math.min(window.innerHeight - 84, startY));
          pill.style.transition = 'none';
          pill.style.top = `${Math.round(clampedY)}px`;
          pill.style.opacity = String((0.25 + progress * 0.75).toFixed(2));
          pill.style.transform = `translate3d(${Math.round(-36 + progress * 52)}px, -50%, 0) scale(${(0.84 + progress * 0.22).toFixed(2)})`;
          const ready = lastDx >= TRIGGER_DX;
          if (ready !== wasReady) {
            wasReady = ready;
            pill.classList.toggle('is-ready', ready);
            if (ready) triggerHaptic(10);
          }
        }, { passive: true });

        const finishTouch = () => {
          if (!tracking) return;
          const elapsed = Date.now() - startTs;
          const shouldBack = locked && (lastDx >= TRIGGER_DX || (lastDx >= 42 && elapsed < 220));
          tracking = false;
          locked = false;
          wasReady = false;
          hidePill();
          if (shouldBack) {
            performBackNavigation();
          }
        };

        document.addEventListener('touchend', finishTouch, { passive: true });
        document.addEventListener('touchcancel', () => {
          if (tracking) {
            tracking = false;
            locked = false;
            wasReady = false;
            hidePill();
          }
        }, { passive: true });
      }

      function updateSidebarBadges() {
        // Badges synced inline per view
      }

