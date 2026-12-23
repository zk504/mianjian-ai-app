import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';
import type { InterviewReportData, ResumeDiagnosis } from './ai.js';

const BUNDLED_CHINESE_FONT = fileURLToPath(
  new URL('../assets/fonts/NotoSansCJKsc-Regular.otf', import.meta.url),
);
const WINDOWS_FALLBACK_FONT = 'C:\\Windows\\Fonts\\simhei.ttf';
const CONTENT_LEFT = 52;
const CONTENT_WIDTH = 491;
const CONTENT_RIGHT = CONTENT_LEFT + CONTENT_WIDTH;
const PAGE_BOTTOM = 760;

let cachedFontPath: string | null = null;

function resolveChineseFont(): string {
  if (cachedFontPath) return cachedFontPath;
  const candidates = [
    process.env.PDF_FONT_PATH,
    BUNDLED_CHINESE_FONT,
    WINDOWS_FALLBACK_FONT,
  ].filter((candidate): candidate is string => Boolean(candidate));
  const found = candidates.find((candidate) => fs.existsSync(candidate));
  if (!found) {
    throw new Error(
      '未找到中文字体，请确认 server/assets/fonts/NotoSansCJKsc-Regular.otf 存在，或设置 PDF_FONT_PATH',
    );
  }
  cachedFontPath = found;
  return found;
}

function createDoc(title: string, subtitle: string) {
  const doc = new PDFDocument({
    size: 'A4',
    margins: { top: 46, left: CONTENT_LEFT, right: 52, bottom: 46 },
    info: { Title: title, Author: '面见 AI' },
  });
  doc.registerFont('cn', resolveChineseFont());
  doc.font('cn');
  doc.fontSize(20).fillColor('#13253d').text(title, CONTENT_LEFT, 46, {
    width: CONTENT_WIDTH,
  });
  doc.moveDown(0.25);
  doc.fontSize(9.5).fillColor('#6d7c8e').text(subtitle, CONTENT_LEFT, doc.y, {
    width: CONTENT_WIDTH,
    lineGap: 2,
  });
  doc.moveDown(0.7);
  doc
    .strokeColor('#dbe3ec')
    .lineWidth(0.8)
    .moveTo(CONTENT_LEFT, doc.y)
    .lineTo(CONTENT_RIGHT, doc.y)
    .stroke();
  doc.y += 24;
  return doc;
}

function ensureSpace(doc: PDFKit.PDFDocument, height = 80): void {
  if (doc.y + height > PAGE_BOTTOM) doc.addPage();
}

function section(doc: PDFKit.PDFDocument, title: string): void {
  ensureSpace(doc, 64);
  const y = doc.y + 12;
  doc.rect(CONTENT_LEFT, y, 3, 13).fill('#2f8c74');
  doc.fontSize(12.5).fillColor('#13253d').text(title, CONTENT_LEFT + 10, y - 1, {
    width: CONTENT_WIDTH - 10,
  });
  doc.y = y + 20;
  doc
    .strokeColor('#e2e8f0')
    .lineWidth(0.6)
    .moveTo(CONTENT_LEFT, doc.y)
    .lineTo(CONTENT_RIGHT, doc.y)
    .stroke();
  doc.y += 12;
}

function bodyText(doc: PDFKit.PDFDocument, text: string): void {
  ensureSpace(doc, 36);
  doc.fontSize(9.6).fillColor('#3b4d61').text(text, CONTENT_LEFT, doc.y, {
    width: CONTENT_WIDTH,
    lineGap: 3,
  });
  doc.y += 8;
}

function bullet(doc: PDFKit.PDFDocument, text: string): void {
  ensureSpace(doc, 28);
  const y = doc.y;
  doc.circle(CONTENT_LEFT + 5, y + 6, 2).fill('#2f8c74');
  doc.fontSize(9.5).fillColor('#3b4d61').text(text, CONTENT_LEFT + 14, y, {
    width: CONTENT_WIDTH - 16,
    lineGap: 3,
  });
  doc.y += 3;
}

function numbered(doc: PDFKit.PDFDocument, index: number, text: string): void {
  ensureSpace(doc, 30);
  doc.fontSize(9.5).fillColor('#3b4d61').text(`${index}. ${text}`, CONTENT_LEFT + 6, doc.y, {
    width: CONTENT_WIDTH - 8,
    lineGap: 4,
    indent: 10,
  });
  doc.y += 4;
}

function scoreCard(
  doc: PDFKit.PDFDocument,
  score: number,
  label: string,
  notes?: [string, string],
): void {
  ensureSpace(doc, 110);
  const y = doc.y;
  doc.roundedRect(CONTENT_LEFT, y, CONTENT_WIDTH, 86, 8).fill('#f3f7fb');
  doc.fontSize(34).fillColor('#2a5f9e').text(String(score), CONTENT_LEFT + 18, y + 14, {
    width: 90,
  });
  doc.fontSize(10).fillColor('#6d7c8e').text('/ 100', CONTENT_LEFT + 112, y + 30, {
    width: 80,
  });
  doc.fontSize(10.5).fillColor('#13253d').text(label, CONTENT_LEFT + 112, y + 47, {
    width: 220,
  });
  if (notes) {
    doc
      .moveTo(CONTENT_LEFT + 320, y + 24)
      .lineTo(CONTENT_LEFT + 320, y + 62)
      .strokeColor('#dfe8f1')
      .lineWidth(0.8)
      .stroke();
    doc.fontSize(8.8).fillColor('#6d7c8e').text(notes[0], CONTENT_LEFT + 335, y + 28, {
      width: 140,
      align: 'right',
    });
    doc.fontSize(8.8).fillColor('#6d7c8e').text(notes[1], CONTENT_LEFT + 335, y + 47, {
      width: 140,
      align: 'right',
    });
  }
  doc.y = y + 102;
}

function formatPdfExportTime(): string {
  return new Date()
    .toLocaleString('zh-CN', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    })
    .replace(/\//g, '-');
}

function footer(doc: PDFKit.PDFDocument, text: string): void {
  ensureSpace(doc, 32);
  const y = doc.y + 10;
  doc.fontSize(8.5).fillColor('#93a1b1').text(text, CONTENT_LEFT, y, {
    width: CONTENT_WIDTH - 175,
    lineBreak: false,
  });
  doc.fontSize(8).fillColor('#a5b1bf').text(`导出时间：${formatPdfExportTime()}`, CONTENT_LEFT, y, {
    width: CONTENT_WIDTH,
    align: 'right',
    lineBreak: false,
  });
}

export function createReportPdf(
  report: InterviewReportData,
  meta: {
    studentName: string;
    mode: string;
    startedAt: string;
    endedAt: string;
    questionCount: number;
    resumeName: string;
  },
): PDFKit.PDFDocument {
  const doc = createDoc(
    '模拟面试复盘报告',
    `${meta.studentName} · ${meta.mode} · ${new Date(meta.startedAt).toLocaleString(
      'zh-CN',
    )} · ${meta.questionCount} 轮问答`,
  );

  doc.fontSize(10).fillColor('#6d7c8e').text(`简历：${meta.resumeName}`, CONTENT_LEFT, doc.y, {
    width: CONTENT_WIDTH,
  });
  doc.y += 6;
  scoreCard(doc, report.score, '综合得分');

  section(doc, '总体评价');
  bodyText(doc, report.summary);

  section(doc, '能力维度');
  for (const dimension of report.dimensions) {
    ensureSpace(doc, 34);
    doc.fontSize(9.5).fillColor('#3b4d61').text(dimension.name, CONTENT_LEFT, doc.y, {
      width: 360,
    });
    doc.fontSize(9.5).fillColor('#1f6f5c').text(`${dimension.score}`, CONTENT_LEFT + 420, doc.y - 12, {
      width: 60,
      align: 'right',
    });
    const barY = doc.y + 4;
    doc.rect(CONTENT_LEFT, barY, CONTENT_WIDTH, 4).fill('#e7edf3');
    doc
      .rect(CONTENT_LEFT, barY, Math.max(4, (CONTENT_WIDTH * dimension.score) / 100), 4)
      .fill('#2f8c74');
    doc.y = barY + 14;
  }

  section(doc, '回答亮点');
  (report.highlights.length ? report.highlights : ['暂无明显亮点，建议补充具体行动与结果。']).forEach(
    (item) => bullet(doc, item),
  );

  section(doc, '主要短板');
  (report.weaknesses.length ? report.weaknesses : ['暂无明显短板，建议继续补充项目深度。']).forEach(
    (item) => bullet(doc, item),
  );

  section(doc, '逐轮改进建议');
  report.suggestions.forEach((item, index) => {
    ensureSpace(doc, 52);
    doc.fontSize(9.5).fillColor('#13253d').text(`${index + 1}. ${item.question}`, {
      width: CONTENT_WIDTH,
      lineGap: 2,
    });
    doc.y += 3;
    doc.fontSize(9).fillColor('#3b4d61').text(`建议：${item.advice}`, CONTENT_LEFT + 12, doc.y, {
      width: CONTENT_WIDTH - 12,
      lineGap: 4,
    });
    doc.y += 10;
  });

  footer(doc, '本报告由面见 AI 生成，仅用于个人复盘。');
  return doc;
}

export function createDiagnosisPdf(
  diagnosis: ResumeDiagnosis,
  meta: { studentName: string; resumeName: string; targetRole: string; createdAt: string },
): PDFKit.PDFDocument {
  const doc = createDoc(
    '简历诊断报告',
    `${meta.studentName} · ${meta.resumeName} · ${new Date(meta.createdAt).toLocaleString('zh-CN')}`,
  );

  doc.fontSize(10).fillColor('#6d7c8e').text(`目标岗位：${meta.targetRole || '未填写'}`, CONTENT_LEFT, doc.y, {
    width: CONTENT_WIDTH,
  });
  doc.y += 8;
  scoreCard(doc, diagnosis.score, '岗位匹配度', [
    `${diagnosis.keywords.length} 个关键词标签`,
    `${diagnosis.flaws.length} 个主要问题`,
  ]);

  section(doc, '诊断结论');
  bodyText(doc, diagnosis.summary);

  section(doc, '核心优势');
  (diagnosis.strengths.length
    ? diagnosis.strengths
    : ['已提供基础简历文本，可继续补充与岗位相关的项目细节。']
  ).forEach((item) => bullet(doc, item));

  section(doc, '主要问题');
  (diagnosis.flaws.length
    ? diagnosis.flaws
    : ['暂未发现明显问题；建议补充量化结果和岗位关键词。']
  ).forEach((item) => bullet(doc, item));

  section(doc, '修改建议');
  (diagnosis.suggestions.length
    ? diagnosis.suggestions
    : ['按“背景 - 任务 - 行动 - 结果”补充项目描述，并加入可验证指标。']
  ).forEach((item, index) => numbered(doc, index + 1, item));

  footer(doc, '本报告只提供修改建议，不修改原 PDF 文件。');
  return doc;
}
