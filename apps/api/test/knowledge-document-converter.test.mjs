import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PageIndexRuntimeService } from '../src/knowledge/pageindex-runtime.service.ts';
import { resolveKnowledgeDocumentFormat } from '../src/knowledge/knowledge.service.ts';

const apiRoot = fileURLToPath(new URL('../', import.meta.url));
const runtimePython = join(
  apiRoot,
  'resources',
  'pageindex',
  'runtime',
  process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python',
);

function python(args) {
  const result = spawnSync(runtimePython, args, { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return result.stdout;
}

function containsText(text, value) {
  return text.replace(/\s+/g, '').includes(value.replace(/\s+/g, ''));
}

function pdfText(path) {
  return JSON.parse(python([
    '-c',
    'import json, sys, pypdfium2 as pdfium; from PyPDF2 import PdfReader; pdf = pdfium.PdfDocument(sys.argv[1]); text = "\\n".join(page.get_textpage().get_text_range() for page in pdf); citation_text = "\\n".join(page.extract_text() or "" for page in PdfReader(sys.argv[1]).pages); print(json.dumps({"pages": len(pdf), "text": text, "citationText": citation_text}, ensure_ascii=False)); pdf.close()',
    path,
  ]));
}

async function withWorkspace(run) {
  const directory = mkdtempSync(join(tmpdir(), 'oteam-document-converter-test-'));
  const previousHome = process.env.OTEAM_HOME;
  const previousPython = process.env.OTEAM_PAGEINDEX_PYTHON;
  const previousWorker = process.env.OTEAM_PAGEINDEX_WORKER;
  process.env.OTEAM_HOME = directory;
  process.env.OTEAM_PAGEINDEX_PYTHON = runtimePython;
  process.env.OTEAM_PAGEINDEX_WORKER = join(apiRoot, 'resources', 'pageindex', 'worker.py');
  try {
    await run(directory, new PageIndexRuntimeService());
  } finally {
    if (previousHome === undefined) delete process.env.OTEAM_HOME;
    else process.env.OTEAM_HOME = previousHome;
    if (previousPython === undefined) delete process.env.OTEAM_PAGEINDEX_PYTHON;
    else process.env.OTEAM_PAGEINDEX_PYTHON = previousPython;
    if (previousWorker === undefined) delete process.env.OTEAM_PAGEINDEX_WORKER;
    else process.env.OTEAM_PAGEINDEX_WORKER = previousWorker;
    rmSync(directory, { recursive: true, force: true });
  }
}

function createDocx(path) {
  python(['-c', `
import sys, zipfile
xml = '''<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>中文 DOCX 标题</w:t></w:r></w:p><w:p><w:r><w:t>第一段 &amp; 内容</w:t></w:r><w:r><w:tab/><w:t>制表符</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>单元格一</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>单元格二</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>'''
with zipfile.ZipFile(sys.argv[1], 'w') as archive:
    archive.writestr('[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>')
    archive.writestr('word/document.xml', xml)
`, path]);
}

test('document format resolution accepts requested formats and rejects binaries', () => {
  for (const name of ['a.pdf', 'a.txt', 'a.log', 'a.text', 'a.md', 'a.doc', 'a.docx', 'main.py', 'app.tsx', 'Dockerfile']) {
    assert.ok(resolveKnowledgeDocumentFormat(name), name);
  }
  assert.equal(resolveKnowledgeDocumentFormat('main.PY')?.extension, 'py');
  assert.equal(resolveKnowledgeDocumentFormat('README.md')?.mimeType, 'text/markdown');
  assert.equal(resolveKnowledgeDocumentFormat('Dockerfile')?.sourceName, 'source');
  assert.equal(resolveKnowledgeDocumentFormat('photo.png'), null);
  assert.equal(resolveKnowledgeDocumentFormat('program.exe'), null);
});

test('text, Markdown, logs, and source files become searchable PDFs', async () => {
  await withWorkspace(async (directory, runtime) => {
    const samples = [
      ['notes.txt', '中文知识库测试\n第二行内容', ['中文知识库测试', '第二行内容']],
      ['service.log', '2026-11-30 INFO 服务启动\n2026-11-30 ERROR 连接失败', ['服务启动', '连接失败']],
      ['README.md', '# 项目说明\n\n这是 **Markdown** 内容。', ['项目说明', 'Markdown']],
      ['main.ts', 'function hello() {\n  return "你好，世界";\n}\nconsole.log(hello());', ['function hello', '你好，世界']],
    ];
    for (const [name, content, expected] of samples) {
      const sourcePath = join(directory, name);
      const outputPath = join(directory, `${name}.pdf`);
      writeFileSync(sourcePath, content);
      const result = await runtime.convert({ sourcePath, outputPath, originalName: name });
      assert.ok(result.pageCount >= 1);
      assert.ok(result.characters > 0);
      const extracted = pdfText(outputPath);
      for (const value of expected) {
        assert.ok(containsText(extracted.text, value), `${name}: ${value}`);
        assert.ok(containsText(extracted.citationText, value), `${name} citation: ${value}`);
      }
      assert.match(readFileSync(outputPath).subarray(0, 5).toString(), /^%PDF-$/);
    }
  });
});

test('UTF BOM and legacy Chinese text encodings are decoded before PDF generation', async () => {
  await withWorkspace(async (directory, runtime) => {
    const utf16 = join(directory, 'utf16.txt');
    writeFileSync(utf16, Buffer.from(`\ufeffUTF-16 中文内容\n第二行`, 'utf16le'));
    await runtime.convert({ sourcePath: utf16, outputPath: join(directory, 'utf16.pdf'), originalName: 'utf16.txt' });
    assert.ok(containsText(pdfText(join(directory, 'utf16.pdf')).text, 'UTF-16 中文内容'));

    const gbk = join(directory, 'gbk.log');
    python(['-c', 'import sys; open(sys.argv[1], "wb").write("GBK 中文日志\\n连接成功".encode("gbk"))', gbk]);
    await runtime.convert({ sourcePath: gbk, outputPath: join(directory, 'gbk.pdf'), originalName: 'gbk.log' });
    const extracted = pdfText(join(directory, 'gbk.pdf')).text;
    assert.ok(containsText(extracted, 'GBK 中文日志'));
    assert.ok(containsText(extracted, '连接成功'));
  });
});

test('DOCX paragraphs, tabs, and tables are converted to searchable PDF text', async () => {
  await withWorkspace(async (directory, runtime) => {
    const sourcePath = join(directory, 'sample.docx');
    const outputPath = join(directory, 'sample.pdf');
    createDocx(sourcePath);
    const result = await runtime.convert({ sourcePath, outputPath, originalName: 'sample.docx' });
    assert.equal(result.format, 'docx');
    const extracted = pdfText(outputPath).text;
    for (const value of ['中文 DOCX 标题', '第一段 & 内容', '制表符', '单元格一', '单元格二']) {
      assert.ok(containsText(extracted, value), value);
    }
  });
});

test('legacy Word 97-2003 DOC piece tables are parsed locally', async () => {
  await withWorkspace(async (directory, runtime) => {
    const sourcePath = join(apiRoot, 'test', 'fixtures', 'knowledge-legacy.doc');
    const outputPath = join(directory, 'legacy.pdf');
    const result = await runtime.convert({ sourcePath, outputPath, originalName: 'knowledge-legacy.doc' });
    assert.equal(result.format, 'doc');
    const extracted = pdfText(outputPath).text;
    assert.ok(containsText(extracted, '旧版 DOC 中文测试'));
    assert.ok(containsText(extracted, '第二段 English 123'));
  });
});

test('binary content renamed as text is rejected', async () => {
  await withWorkspace(async (directory, runtime) => {
    const sourcePath = join(directory, 'fake.txt');
    writeFileSync(sourcePath, Buffer.from([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 0, 0, 0]));
    await assert.rejects(
      runtime.convert({ sourcePath, outputPath: join(directory, 'fake.pdf'), originalName: 'fake.txt' }),
      { code: 'CONVERSION_BINARY' },
    );
  });
});
