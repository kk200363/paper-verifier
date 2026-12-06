import {normalizeDocuments,importDocuments} from "./shared/core.js";

const asset = path => new URL("./vendor/" + path, import.meta.url).href;
function sentences(text) {
  return text.replace(/\s+/gu," ").trim().split(/(?<=[。！？])\s*|(?<=[.!?])\s+/u).filter(Boolean);
}
let ocrScript;
async function loadOcr() {
  if (!ocrScript) {
    ocrScript = new Promise((resolve,reject) => {
      const script = document.createElement("script");
      script.src = asset("ocr/dist/tesseract.min.js");
      script.onload = resolve;
      script.onerror = () => reject(Error("OCR 组件加载失败，请刷新后重试。"));
      document.head.append(script);
    }).catch(error => { ocrScript = undefined; throw error; });
  }
  await ocrScript;
  return window.Tesseract.createWorker(["chi_sim","eng"],1,{
    workerPath:asset("ocr/dist/worker.min.js"),corePath:asset("ocr-core/"),langPath:asset("ocr-data/")
  });
}
async function recognize(page, worker) {
  const base = page.getViewport({scale:1});
  const scale = Math.min(2,2600 / Math.max(base.width,base.height));
  const viewport = page.getViewport({scale});
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  try {
    await page.render({canvasContext:canvas.getContext("2d"),viewport}).promise;
    return (await worker.recognize(canvas)).data.text;
  } finally { canvas.height = canvas.width = 0; }
}
async function parsePdf(file, allowOcr, progress) {
  const pdfjs = await import("./vendor/pdfjs/build/pdf.min.js");
  pdfjs.GlobalWorkerOptions.workerSrc = asset("pdfjs/build/pdf.worker.min.js");
  const task = pdfjs.getDocument({data:await file.arrayBuffer(),isEvalSupported:false,
    cMapUrl:asset("pdfjs/cmaps/"),cMapPacked:true,standardFontDataUrl:asset("pdfjs/standard_fonts/")});
  let worker;
  try {
    const pdf = await task.promise;
    const doc = {doc_id:crypto.randomUUID(),title:file.name,input_kind:"pdf",page_count:pdf.numPages,
      sentences:[],sentence_pages:[],ocr_pages:[],empty_pages:[]};
    for (let p = 1; p <= pdf.numPages; p++) {
      const stage = file.name + " · 第 " + p + " / " + pdf.numPages + " 页";
      progress("正在读取 " + stage);
      const page = await pdf.getPage(p);
      const content = await page.getTextContent();
      let lines = sentences(content.items.map(item => item.str || "").join(" "));
      if (!lines.length && allowOcr) {
        progress("正在识别 " + stage);
        worker ??= await loadOcr();
        lines = sentences(await recognize(page,worker));
        if (lines.length) doc.ocr_pages.push(p);
      }
      if (!lines.length) doc.empty_pages.push(p);
      for (const line of lines) { doc.sentences.push(line); doc.sentence_pages.push(p); }
      page.cleanup();
    }
    if (!doc.sentences.length) throw Error(allowOcr ? "OCR 未读出文字，请使用更清晰的 PDF。" : "未读出文字，请勾选 OCR 后重试。");
    return doc;
  } finally {
    try { if (worker) await worker.terminate(); } finally { await task.destroy(); }
  }
}
export async function readMaterial(file, allowOcr, progress) {
  const suffix = file.name.split(".").pop().toLowerCase();
  try {
    if (suffix === "pdf") {
      if (file.size > 30 * 1024 * 1024) throw Error("单个 PDF 超过 30 MB，请缩小文件后重试。");
      return [await parsePdf(file,allowOcr,progress)];
    }
    const text = (await file.text()).replace(/^\uFEFF/u,"");
    if (suffix === "json" || suffix === "jsonl") {
      const records = suffix === "jsonl" ? text.split(/\r?\n/).filter(line => line.trim()).map(line => JSON.parse(line)) : JSON.parse(text);
      const docs = importDocuments(Array.isArray(records) ? records : records.documents ?? [records]);
      if (!docs.length) throw Error("论文库没有文档。");
      return docs;
    }
    if (!["txt","md"].includes(suffix)) throw Error("不支持此文件格式。");
    return normalizeDocuments([{doc_id:crypto.randomUUID(),title:file.name,sentences:sentences(text)}]);
  } catch (error) {
    let message = error.message;
    if (error.name === "PasswordException") message = "请先解锁 PDF，再重新上传。";
    if (error instanceof SyntaxError) message = "JSON 格式错误，请检查文件。";
    throw Error(file.name + "：" + message);
  }
}
