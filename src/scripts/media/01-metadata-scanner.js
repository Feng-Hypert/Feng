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

      async function computeFileHeaderSliceSize(file) {
        const probeSize = Math.min(file.size, 256 * 1024);
        const headerInspectLen = Math.min(file.size, 16);
        if (headerInspectLen < 12) return probeSize;
        const magicBuf = await file.slice(0, headerInspectLen).arrayBuffer();
        const probeBytes = new Uint8Array(magicBuf);
        if (probeBytes.length >= 10 && probeBytes[0] === 0x49 && probeBytes[1] === 0x44 && probeBytes[2] === 0x33) {
          const tagSize =
            ((probeBytes[6] & 0x7f) << 21) |
            ((probeBytes[7] & 0x7f) << 14) |
            ((probeBytes[8] & 0x7f) << 7) |
            (probeBytes[9] & 0x7f);
          return Math.min(file.size, Math.max(probeSize, 10 + tagSize + 1024), 3 * 1024 * 1024);
        }
        if (probeBytes.length >= 4 && probeBytes[0] === 0x66 && probeBytes[1] === 0x4c && probeBytes[2] === 0x61 && probeBytes[3] === 0x43) {
          return Math.min(file.size, 2 * 1024 * 1024);
        }
        if (probeBytes.length >= 12 && probeBytes[4] === 0x66 && probeBytes[5] === 0x74 && probeBytes[6] === 0x79 && probeBytes[7] === 0x70) {
          return Math.min(file.size, 2 * 1024 * 1024);
        }
        return probeSize;
      }

      // Fast probe-only hash for relinkLocalFiles (matches readMetadataFromFile importProbe byte-for-byte without tag/cover decoding; A-2.21)
      async function computeFileImportProbe(file) {
        if (!file || !globalThis.crypto?.subtle) return '';
        try {
          const neededSize = await computeFileHeaderSliceSize(file);
          const headBuf = await file.slice(0, neededSize).arrayBuffer();
          const digest = await crypto.subtle.digest('SHA-256', headBuf);
          return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
        } catch {
          return '';
        }
      }

      async function readMetadataFromFile(file) {
        const neededSize = await computeFileHeaderSliceSize(file);
        let headBuf = await file.slice(0, neededSize).arrayBuffer();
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

      function usesNativeIos26TabBar() {
        if (!hasNativeDockBridge()) return false;
        const rootCls = document.documentElement.classList;
        if (window.__fengNativeDockMode === 'web-lens' || rootCls.contains('is-legacy-ios-dock')) return false;
        if (window.__fengNativeDockMode === 'ios26' || rootCls.contains('has-native-ios26-dock')) return true;
        const m = String(navigator.userAgent || '').match(/OS (\d+)[._]/i);
        return Boolean(m && Number(m[1]) >= 26);
      }

      function shouldUseRefractiveDockLens() {
        return !usesNativeIos26TabBar();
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
        const isLandscapeSideDock = window.innerWidth > window.innerHeight && window.innerHeight <= 520;
        if (usesNativeIos26TabBar() && !isLandscapeSideDock) {
          const webDock = $('bottom-tab-dock');
          if (webDock) webDock.classList.add('hidden');
        }
      }
      enforceNativeBridgeVisibility();
      setTimeout(enforceNativeBridgeVisibility, 150);
      setTimeout(enforceNativeBridgeVisibility, 600);

      const androidDocumentUris = new Map();
      async function resolveNativeRawFileUri(nativePath, customUri = '') {
        if (customUri) return customUri;
        if (!isCapacitorNative() || !nativePath) return '';
        try {
          const Filesystem = window.Capacitor.Plugins.Filesystem;
          const uriRes = await Filesystem.getUri({ path: nativePath, directory: 'DOCUMENTS' });
          if (hasAndroidPlaybackService() && uriRes?.uri) androidDocumentUris.set(nativePath, uriRes.uri);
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
            <div class="rounded-2xl bg-white/[0.08] border border-white/[0.12] px-3.5 py-2.5 flex items-center justify-between gap-2">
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
          if (hasOnlineSources()) OnlineBridge.invalidateLibraryGroups();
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

      // Index pending additions for duplicate detection, but only publish committed
      // tracks. A failed batch is retried per file so one bad record cannot hide others.
      function createScanBatch(index, candidates, failures) {
        const pending = new Set();
        let count = 0;
        let bytes = 0;
        let lastYield = Date.now();
        async function flush() {
          if (!pending.size) return;
          const tracks = [...pending];
          const records = tracks.map(t => toStorableTrackRecord(t));
          const saved = [];
          if (await dbPutBatch('tracks', records)) {
            saved.push(...tracks);
          } else {
            for (let i = 0; i < records.length; i++) {
              if (await dbPut('tracks', records[i])) saved.push(tracks[i]);
              else failures.push(tracks[i].fileName);
            }
          }
          candidates.push(...saved);
          count += saved.length;
          state.tracks.unshift(...saved.reverse());
          if (saved.length !== tracks.length) Object.assign(index, createTrackLookupIndex(state.tracks));
          pending.clear();
          bytes = 0;
          if (Date.now() - lastYield >= 12) {
            await new Promise(resolve => setTimeout(resolve, 0));
            lastYield = Date.now();
          }
        }
        return {
          get count() { return count; },
          async add(track) {
            pending.add(track);
            index.add(track);
            bytes += 2 * ((track.cover || '').length + (track.lrc || '').length);
            if (pending.size >= 32 || bytes >= 4 * 1024 * 1024) await flush();
          },
          async ensureSaved(track) {
            if (!pending.has(track)) return true;
            await flush();
            return state.tracks.includes(track);
          },
          flush
        };
      }

      window.__fengPickedFolderFiles = (payload) => {
        const prev = window.__fengPickedFolderFiles._tail || Promise.resolve();
        const next = prev.catch(() => {}).then(async () => {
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
        const failures = [];
        let updatedUriCount = 0;
        let skippedCount = 0;
        const trackIdx = createTrackLookupIndex(state.tracks);
        const relinkCandidates = [];
        const batch = createScanBatch(trackIdx, relinkCandidates, failures);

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

          if (existing && await batch.ensureSaved(existing)) {
            const draft = { ...existing };
            let dirty = false;
            if (draft.nativeUri !== fileUri || draft.relKey !== relKey) {
              draft.nativeUri = fileUri;
              draft.relKey = relKey;
              draft.isNativeDoc = true;
              dirty = true;
              updatedUriCount++;
            }
            if (fileSize > 0 && !draft.fileSize) {
              draft.fileSize = fileSize;
              dirty = true;
            }
            if (nativeTitle && (!draft.title || draft.title === fallbackTitle || draft.title === '未知曲目')) {
              draft.title = nativeTitle;
              dirty = true;
            }
            if (nativeArtist && (!draft.artist || draft.artist === '未知歌手')) {
              draft.artist = nativeArtist;
              dirty = true;
            }
            if (nativeAlbum && (!draft.album || draft.album === '未知专辑')) {
              draft.album = nativeAlbum;
              dirty = true;
            }
            if (nativeCover && !draft.hasEmbeddedCover) {
              draft.cover = nativeCover;
              draft.hasEmbeddedCover = true;
              dirty = true;
            }
            if (externalLrc && !draft.lrc) {
              draft.lrc = externalLrc;
              dirty = true;
            }
            if (dirty) {
              if (!(await dbPut('tracks', toStorableTrackRecord(draft)))) {
                failures.push(draft.fileName);
                continue;
              }
              Object.assign(existing, draft);
              trackIdx.add(existing);
            }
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
          await batch.add(trk);
        }
        await batch.flush();
        const addedCount = batch.count;
        const relinkedCount = await reconcilePendingBackupManifest(relinkCandidates);
        if (typeof isUnlistedAndroidSession === 'function' && isUnlistedAndroidSession()
            && state.tracks.some((t) => t.id === state.currentTrackId)) {
          const liveSnap = typeof readAndroidPlayback === 'function' ? readAndroidPlayback() : null;
          if (liveSnap?.live) adoptAndroidPlayback(liveSnap);
          else nativeAudioState.unlistedId = '';
        }
        refreshLibraryQueueIfAppropriate();
        renderLibrary();
        if (!androidPlaybackInitializing && !state.currentTrackId && state.queue.length) {
          await loadTrack(state.queue[0], false);
        } else if (!androidPlaybackInitializing && !state.currentTrackId && state.tracks.length) {
          await loadTrack(state.tracks[0].id, false);
        }
        setAndroidScanBusy(false);
        if (failures.length) showToast('未保存 ' + failures.length + ' 首：' + failures.slice(0, 3).join('、'));
        else if (!silent || addedCount > 0 || relinkedCount > 0) {
          const relinkSuffix = relinkedCount > 0 ? `，已恢复关联 ${relinkedCount} 首备份曲目` : '';
          showToast(
            addedCount > 0
              ? `已从「${folderName}」新增 ${addedCount} 首，跳过 ${skippedCount} 首重复${relinkSuffix}`
              : `「${folderName}」已同步（共 ${files.length} 首，无新增）${relinkSuffix}`
          );
        }
        });
        window.__fengPickedFolderFiles._tail = next;
        return next;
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
              if (!Array.isArray(res?.files) || res.files.some(item =>
                typeof item !== 'string' && (!item || typeof item.name !== 'string' || !item.name))) {
                throw new Error('目录内容不完整');
              }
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
                // Capacitor Android already returns the file URI during readdir.
                if (hasAndroidPlaybackService() && item.uri) androidDocumentUris.set(fullPath, item.uri);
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
              removedIds.push(trk.id);
            }
          }
          if (removedIds.length) {
            if (!audioPaths.length || !(await dbDeleteMany('tracks', removedIds))) {
              showToast('扫描结果为空或索引更新失败，已保留原曲库');
              return 0;
            }
            const gone = new Set(removedIds);
            state.tracks = state.tracks.filter(t => !gone.has(t.id));
            if (gone.has(state.currentTrackId)) {
              invalidatePendingPlaybackLoads();
              audio.pause();
              if (hasNativeAudioBridge()) postNativeAudioMessage({ action: 'stop' });
              state.currentTrackId = null;
              state.isPlaying = false;
            }
          }

          const trackIdx = createTrackLookupIndex(state.tracks);
          const newlyAddedTracks = [];
          const failures = [];
          const batch = createScanBatch(trackIdx, newlyAddedTracks, failures);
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
            if (existing && await batch.ensureSaved(existing)) {
              const draft = { ...existing };
              let dirty = false;
              if (!draft.isNativeDoc || draft.nativePath !== relPath) {
                draft.isNativeDoc = true;
                draft.nativePath = relPath;
                dirty = true;
              }
              if (externalLrc && !draft.lrc) {
                draft.lrc = externalLrc;
                dirty = true;
              }
              if (dirty) {
                if (!(await dbPut('tracks', toStorableTrackRecord(draft)))) {
                  failures.push(draft.fileName);
                  continue;
                }
                Object.assign(existing, draft);
                trackIdx.add(existing);
              }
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
            if (existing && await batch.ensureSaved(existing)) {
              if (externalLrc && !existing.lrc) {
                if (!(await dbPut('tracks', toStorableTrackRecord({ ...existing, lrc: externalLrc })))) {
                  failures.push(fileName);
                  continue;
                }
                existing.lrc = externalLrc;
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
            await batch.add(trk);
          }
          await batch.flush();
          const addedCount = batch.count;
          const relinkedCount = await reconcilePendingBackupManifest(newlyAddedTracks);
          if (typeof isUnlistedAndroidSession === 'function' && isUnlistedAndroidSession()
              && state.tracks.some((t) => t.id === state.currentTrackId)) {
            const liveSnap = typeof readAndroidPlayback === 'function' ? readAndroidPlayback() : null;
            if (liveSnap?.live) adoptAndroidPlayback(liveSnap);
            else nativeAudioState.unlistedId = '';
          }
          refreshLibraryQueueIfAppropriate();
          if (removedIds.length) {
            if (!androidPlaybackInitializing && !state.currentTrackId && state.queue.length) await loadTrack(state.queue[0], false);
            if (typeof syncNativeNextUp === 'function') syncNativeNextUp();
            await saveAppState(true);
          }
          renderLibrary();
          if (failures.length) showToast('未保存 ' + failures.length + ' 首：' + failures.slice(0, 3).join('、'));
          else if (showFeedback) {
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

