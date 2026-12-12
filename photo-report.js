const openPhotoReport = (() => {
  const mime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  const word = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const officeRel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const packageRel = 'http://schemas.openxmlformats.org/package/2006/relationships';
  const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const encoder = new TextEncoder();
  let project, downloadUrl;

  const crcTable = Uint32Array.from({ length: 256 }, (_, index) => {
    let value = index;
    for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    return value;
  });
  function zip(entries) {
    const parts = [], directory = [];
    let offset = 0, directorySize = 0;
    for (const [path, content] of entries) {
      const name = encoder.encode(path);
      const bytes = typeof content === 'string' ? encoder.encode(content) : content;
      let crc = 0xffffffff;
      for (const byte of bytes) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
      crc ^= 0xffffffff;
      const local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true);
      local.setUint16(4, 20, true);
      local.setUint16(12, 33, true);
      local.setUint32(14, crc, true);
      local.setUint32(18, bytes.length, true);
      local.setUint32(22, bytes.length, true);
      local.setUint16(26, name.length, true);
      const central = new DataView(new ArrayBuffer(46));
      central.setUint32(0, 0x02014b50, true);
      central.setUint16(4, 20, true);
      new Uint8Array(central.buffer).set(new Uint8Array(local.buffer, 4, 24), 6);
      central.setUint32(42, offset, true);
      parts.push(local.buffer, name, bytes);
      directory.push(central.buffer, name);
      offset += 30 + name.length + bytes.length;
      directorySize += 46 + name.length;
    }
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, entries.length, true);
    end.setUint16(10, entries.length, true);
    end.setUint32(12, directorySize, true);
    end.setUint32(16, offset, true);
    return new Blob([...parts, ...directory, end.buffer], { type: mime });
  }

  const escape = text => String(text).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replace(/[&<>"']/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&apos;' })[ch]);
  const textRun = (text, size = 22) => `<w:r><w:rPr><w:rFonts w:ascii="DFKai-SB" w:hAnsi="DFKai-SB" w:eastAsia="標楷體"/><w:sz w:val="${size}"/></w:rPr><w:t xml:space="preserve">${escape(text)}</w:t></w:r>`;
  const paragraph = (runs, align = 'center') => `<w:p><w:pPr><w:spacing w:before="0" w:after="0"/><w:jc w:val="${align}"/></w:pPr>${runs}</w:p>`;
  const cell = (runs, width, span = 1, align = 'center', vertical = 'center') => `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/>${span > 1 ? `<w:gridSpan w:val="${span}"/>` : ''}<w:vAlign w:val="${vertical}"/></w:tcPr>${paragraph(runs, align)}</w:tc>`;
  const row = (cells, height, exact = false) => `<w:tr><w:trPr><w:cantSplit/><w:trHeight w:val="${height}" w:hRule="${exact ? 'exact' : 'atLeast'}"/></w:trPr>${cells}</w:tr>`;
  const rel = (id, type, target) => `<Relationship Id="${id}" Type="${officeRel}/${type}" Target="${target}"/>`;
  const relationships = items => `${xml}<Relationships xmlns="${packageRel}">${items.join('')}</Relationships>`;
  const columns = [3858, 3853, 1586];
  const borders = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
    .map(side => `<w:${side} w:val="single" w:sz="4" w:color="000000"/>`).join('');

  function picture(index, width, height, column) {
    const maxWidth = (columns[column] - 220) * 635;
    const maxHeight = 2690 * 635;
    const scale = Math.min(maxWidth / width, maxHeight / height);
    const cx = Math.round(width * scale), cy = Math.round(height * scale);
    return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${index}" name="施工照片 ${index}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="0" name="photo-${index}.jpg"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="photo${index}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
  }

  async function makeDocument(rows, details, onProgress) {
    const entries = [], imageRelationships = [];
    const total = rows.reduce((sum, item) => sum + Number(Boolean(item.before)) + Number(Boolean(item.after)), 0);
    const pages = [];
    let tableRows = '';
    const table = contents => `<w:tbl><w:tblPr><w:tblW w:w="9297" w:type="dxa"/><w:jc w:val="center"/><w:tblBorders>${borders}</w:tblBorders><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid><w:gridCol w:w="3858"/><w:gridCol w:w="1217"/><w:gridCol w:w="2636"/><w:gridCol w:w="1586"/></w:tblGrid>${row(cell(textRun('施工樓層：' + details.floor), 5075, 2, 'left') + cell(textRun('施工區域：' + details.area), 4222, 2, 'left'), 312)}${row(cell(textRun('施工前'), 3858) + cell(textRun('施工後'), 3853, 2) + cell(textRun('位置編號'), 1586), 323)}${contents}</w:tbl>`;

    async function embed(photo, column) {
      if (!photo) return '';
      const url = await imgURL(photo.fileId || photo.thumbId);
      if (!url) throw new Error('有照片無法下載，請確認網路後重試。');
      const image = await loadImage(url);
      const scale = Math.min(1, 900 / Math.max(image.naturalWidth, image.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', .86));
      if (!blob) throw new Error('無法處理施工照片。');
      const index = imageRelationships.length + 1;
      const name = `media/photo-${index}.jpg`;
      entries.push(['word/' + name, new Uint8Array(await blob.arrayBuffer())]);
      imageRelationships.push(rel('photo' + index, 'image', name));
      onProgress(index, total);
      return picture(index, canvas.width, canvas.height, column);
    }
    for (const [index, item] of rows.entries()) {
      const before = await embed(item.before, 0);
      const after = await embed(item.after, 1);
      tableRows += row(cell(before, 3858) + cell(after, 3853, 2) + cell(textRun('編號' + item.number), 1586, 1, 'left', 'top'), 2778, true);
      if ((index + 1) % 5 === 0 || index === rows.length - 1) {
        pages.push(table(tableRows));
        tableRows = '';
      }
    }

    const pageBreak = '<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/></w:pPr><w:r><w:br w:type="page"/></w:r></w:p>';
    const section = '<w:sectPr><w:headerReference w:type="default" r:id="header"/><w:footerReference w:type="default" r:id="footer"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1019" w:right="851" w:bottom="567" w:left="1134" w:header="425" w:footer="284" w:gutter="0"/></w:sectPr>';
    entries.push(
      ['[Content_Types].xml', `${xml}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="jpg" ContentType="image/jpeg"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/header.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/><Override PartName="/word/footer.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/></Types>`],
      ['_rels/.rels', relationships([rel('document', 'officeDocument', 'word/document.xml')])],
      ['word/_rels/document.xml.rels', relationships([rel('header', 'header', 'header.xml'), rel('footer', 'footer', 'footer.xml'), ...imageRelationships])],
      ['word/header.xml', `${xml}<w:hdr xmlns:w="${word}">${paragraph(textRun(details.title, 32))}</w:hdr>`],
      ['word/footer.xml', `${xml}<w:ftr xmlns:w="${word}"><w:p><w:pPr><w:pBdr><w:top w:val="double" w:sz="6" w:space="2" w:color="702421"/></w:pBdr><w:spacing w:before="0" w:after="0"/><w:jc w:val="right"/></w:pPr>${textRun('頁 ', 18)}<w:fldSimple w:instr="PAGE"><w:r><w:rPr><w:sz w:val="18"/></w:rPr><w:t>1</w:t></w:r></w:fldSimple></w:p></w:ftr>`],
      ['word/document.xml', `${xml}<w:document xmlns:w="${word}" xmlns:r="${officeRel}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>${pages.join(pageBreak)}${section}</w:body></w:document>`]
    );
    return zip(entries);
  }

  const status = $('#reportStatus');
  const download = $('#saveReport');
  const generate = $('#makeReport');
  function clearDownload() {
    if (downloadUrl) URL.revokeObjectURL(downloadUrl);
    downloadUrl = '';
    download.removeAttribute('href');
    download.hidden = true;
  }
  function reportRows(projectId) {
    const markers = S.markers.filter(marker => marker.projectId === projectId).sort((a, b) => a.n - b.n);
    return markers.flatMap(marker => {
      const photos = photosOf(marker.id);
      const before = photos.filter(photo => photo.stage === 'before');
      const after = photos.filter(photo => photo.stage === 'after');
      return Array.from({ length: Math.max(before.length, after.length) }, (_, index) => ({
        number: marker.n, before: before[index], after: after[index]
      }));
    });
  }

  generate.onclick = async () => {
    const rows = reportRows(project.id);
    clearDownload();
    if (!rows.length) {
      status.textContent = '這個場所還沒有施工前或施工後照片。';
      return;
    }
    const details = {
      title: $('#reportTitle').value.trim() || project.name,
      floor: $('#reportFloor').value.trim(),
      area: $('#reportArea').value.trim()
    };
    generate.disabled = true;
    status.textContent = '正在整理照片…';
    try {
      const file = await makeDocument(rows, details, (done, total) => {
        status.textContent = `正在處理照片 ${done}／${total}…`;
      });
      downloadUrl = URL.createObjectURL(file);
      download.href = downloadUrl;
      download.download = details.title.replace(/[\\/:*?"<>|\u0000-\u001F]/g, '_') + '－施工照片.docx';
      download.hidden = false;
      status.textContent = 'Word 檔已產生。';
    } catch (error) {
      status.textContent = error.message || '無法產生 Word 檔。';
    } finally {
      generate.disabled = false;
    }
  };

  return selectedProject => {
    if (generate.disabled && project?.id !== selectedProject.id) {
      toast('另一個場所的 Word 檔正在產生，請稍候。');
      return;
    }
    if (project?.id !== selectedProject.id) {
      clearDownload();
      project = selectedProject;
      $('#reportTitle').value = project.name;
      $('#reportFloor').value = '';
      $('#reportArea').value = '';
      status.textContent = '';
    }
    openSheet('#reportSheet');
  };
})();
