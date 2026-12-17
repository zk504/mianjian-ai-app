// Generates a small Chinese test resume PDF. Usage: node scripts/make-test-pdf.cjs [output.pdf]
const fs = require('fs');
const path = require('path');

const SERVER_DIR = path.resolve(__dirname, '..', 'server');
let PDFDocument;
try {
  PDFDocument = require('pdfkit');
} catch {
  PDFDocument = require(path.join(SERVER_DIR, 'node_modules', 'pdfkit'));
}

const FONT_PATH = path.join(SERVER_DIR, 'assets', 'fonts', 'NotoSansCJKsc-Regular.otf');

function createTestPdf(outPath) {
  return new Promise((resolve, reject) => {
    const dir = path.dirname(outPath);
    fs.mkdirSync(dir, { recursive: true });
    const doc = new PDFDocument({
      size: 'A4',
      margins: { top: 50, left: 52, right: 52, bottom: 50 },
    });
    const stream = fs.createWriteStream(outPath);
    stream.on('error', reject);
    stream.on('finish', () => resolve(outPath));
    doc.pipe(stream);
    doc.font(FONT_PATH).fontSize(20).text('张同学');
    doc.moveDown(0.4);
    doc
      .fontSize(11)
      .text('求职意向：后端开发工程师    电话：138-0000-0000    邮箱：zhang@example.com');
    doc.moveDown(1);
    doc.fontSize(13).text('教育背景');
    doc.fontSize(10.5).text('2022.09 - 2026.06  某大学  计算机科学与技术  本科');
    doc.moveDown(0.8);
    doc.fontSize(13).text('项目经历');
    doc.fontSize(10.5).text('校园招聘平台（2025.03 - 2025.08）');
    doc
      .fontSize(10.5)
      .text('使用 React 与 Express 开发简历模块和面试预约功能，独立完成接口设计与联调。');
    doc
      .fontSize(10.5)
      .text('通过 MySQL 索引优化将简历列表查询耗时降低 40%，并补充核心流程的自动化测试。');
    doc.moveDown(0.8);
    doc.fontSize(13).text('技能');
    doc.fontSize(10.5).text('Java、TypeScript、React、Express、MySQL、Git、Linux');
    doc.end();
  });
}

module.exports = { createTestPdf };

if (require.main === module) {
  const outPath = process.argv[2] || path.join(require('os').tmpdir(), 'mianjian-resume-cn.pdf');
  createTestPdf(path.resolve(outPath))
    .then((file) => console.log('written', file, fs.statSync(file).size, 'bytes'))
    .catch((error) => {
      console.error(error);
      process.exit(1);
    });
}
