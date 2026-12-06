import { API_ORIGIN } from "./api-config.js";
import {readMaterial} from "./materials.js";
import {normalizeDocuments} from "./shared/core.js";

const el = id => document.getElementById(id);
const names = {SUPPORT:"支持",CONTRADICT:"反驳",NOT_ENOUGH_INFO:"证据不足",NEEDS_REVIEW:"需要人工检查",ERROR:"运行错误"};
const roles = {target:"待核验论文",library:"导入的论文库",corpus:"站点文献库"};
const keyOf = row => row.status === "ok" ? row.label : row.status === "needs_review" ? "NEEDS_REVIEW" : "ERROR";
const followUp = {
  SUPPORT:"对照引文核对研究对象、指标和适用条件，尤其留意“所有”“显著”等限定词。",
  CONTRADICT:"检查命题和引文的比较对象及方向。若原文只在部分条件下成立，可缩小理解的适用范围后再次分析。",
  NOT_ENOUGH_INFO:"检查是否缺少所需实验或指标。可以补充直接讨论该条件的文献后再次分析。",
  NEEDS_REVIEW:"按本篇提示核对 PDF 原页、表注或识别文字，再决定能否引用。",
  ERROR:"按上方原因检查材料或服务后重试。本篇尚无有效的证据判断。"
};
const progress = text => { el("progress").textContent = text; };
let materials, report, busy = false;
let textVerificationAvailable = false;
let textOnly = false;
const pdfUrls = new Map();
function node(tag,text,cls) {
  const element = document.createElement(tag);
  if (text != null) element.textContent = text;
  if (cls) element.className = cls;
  return element;
}
function resetReport() {
  report = null;
  el("export").disabled = true;
  el("results").replaceChildren(node("p","分析完成后，可在这里核对生成的命题、逐篇判断和证据页码。","empty"));
  progress("");
  el("progress").className = "";
}
function resetMaterials() {
  materials = null;
  for (const url of pdfUrls.values()) URL.revokeObjectURL(url);
  pdfUrls.clear();
  el("extract").replaceChildren();
  resetReport();
}
function details(title, body) {
  const box = node("details");
  box.append(node("summary",title),body);
  return box;
}
async function prepare() {
  if (materials) return materials;
  const target = el("paper").files[0];
  if (!target || !/\.pdf$/i.test(target.name)) throw Error("请选择一篇待核验的 PDF。");
  const docs = [], files = new Map();
  for (const file of [target,...el("library").files]) {
    const read = await readMaterial(file,el("ocr").checked,progress);
    docs.push(...read);
    if (/\.pdf$/i.test(file.name)) files.set(read[0].doc_id,file);
  }
  normalizeDocuments(docs);
  const list = node("div",null,"sourceText");
  for (const doc of docs) {
    list.append(node("h3",doc.title));
    if (doc.ocr_pages?.length) list.append(node("p","OCR 页：" + doc.ocr_pages.join("、") + "。请对照原页检查数字、单位和否定词。"));
    if (doc.empty_pages?.length) list.append(node("p","未读到文字的页：" + doc.empty_pages.join("、")));
    let previous;
    doc.sentences.forEach((text,i) => {
      const p = doc.sentence_pages?.[i];
      if (p !== previous) { list.append(node("strong","第 " + p + " 页")); previous = p; }
      list.append(node("div",text));
    });
  }
  for (const [id,file] of files) pdfUrls.set(id,URL.createObjectURL(file));
  el("extract").replaceChildren(details("查看提取文字 · " + docs.length + " 篇", list));
  materials = {docs,files};
  return materials;
}
function notes(row) {
  const messages = [];
  for (const key of ["issues","limitations","parse_warnings"]) {
    for (const item of Array.isArray(row[key]) ? row[key] : []) {
      if (typeof item === "string") messages.push(item);
      else if (item?.message) messages.push((item.page ? "第 " + item.page + " 页：" : "") + item.message);
    }
  }
  if (row.ocr_pages?.length) messages.push("使用 OCR 的页：" + row.ocr_pages.join("、") + "。请对照原页核对识别文字。");
  if (row.empty_pages?.length) messages.push("未提取到文字的页：" + row.empty_pages.join("、"));
  return messages;
}
function locationOf(ev) {
  const parts = [];
  if (ev.page_number) parts.push("PDF 第 " + ev.page_number + " 页");
  if (ev.source_type === "table_cell") parts.push("表格单元格",ev.cell_checked ? "已对照解析表" : "待核对原页");
  if (ev.paragraph_id != null) parts.push("段落 " + ev.paragraph_id);
  if (Number.isInteger(ev.sentence_id)) parts.push("句子编号 " + ev.sentence_id + "（从 0 起）");
  return parts.join(" · ") || "引文";
}
function link(text,url) {
  const a = node("a",text);
  a.href = url; a.target = "_blank"; a.rel = "noopener noreferrer";
  return a;
}
function paper(row) {
  const article = node("article",null,"paper");
  const head = node("div",null,"rowhead");
  const key = keyOf(row);
  head.append(node("h3",row.title),node("span",names[key],"badge " + key));
  article.append(head,node("div",provenance(row),"meta"),node("p",row.reason || row.error));
  for (const ev of row.evidence) {
    const meta = node("div",locationOf(ev),"meta");
    if (pdfUrls.has(row.doc_id) && ev.page_number) {
      meta.append(" · ",link("打开原页",pdfUrls.get(row.doc_id) + "#page=" + ev.page_number));
    }
    article.append(meta,node("blockquote",ev.quote));
  }
  if (row.source_url && /^https?:\/\//i.test(row.source_url)) article.append(link("查看论文出处",row.source_url));
  for (const note of notes(row)) article.append(node("p",note,"meta"));
  article.append(details("下一步如何复核",node("p",followUp[key])));
  return article;
}
function provenance(row) {
  const method = {PDF:"按原始 PDF 核验",TEXT:"按提取文字核验",ABSTRACT:"仅核验摘要"};
  const backend = {module:"团队核验函数",chat:"通用对话模型核验"};
  return [roles[row.role],method[row.method],backend[row.verification_backend],row.doc_id].filter(Boolean).join(" · ");
}
function scopeText(data) {
  if (data.results.length === 1 && data.results[0].role === "target" && data.scope.library_total === 0)
    return "核验范围：仅你上传的《" + data.results[0].title + "》。";
  return "已给出证据判断 " + data.summary.judged + " / " + data.results.length + " 篇。相关论文库共 " +
    data.scope.library_total + " 篇，按关键词匹配选入 " + data.scope.library_selected + " 篇。";
}
function render(data) {
  const box = el("results");
  const claim = node("div",null,"claim");
  claim.append(node("strong",data.generated_by === "original_text" ? "本次核验的原文" : "本次核验的英文命题"),node("p",data.claim),
    details("对照我提交的理解",node("p",data.user_understanding)));
  if (data.claim_note) claim.append(node("p",data.claim_note));
  const counts = node("div",null,"tiles");
  for (const [key,label] of Object.entries(names))
    counts.append(node("span",label + " " + data.summary.counts[key],"badge " + key));
  box.replaceChildren(claim,node("p",scopeText(data),"scope"),counts);
  if (data.scope.unselected?.length) {
    const list = node("ul");
    for (const doc of data.scope.unselected) list.append(node("li",doc.title + " · " + doc.doc_id));
    box.append(details("查看未进入本次核验的文献",list));
  }
  if (data.summary.conflicting) box.append(node("p","不同来源同时给出支持和反驳。请比较各篇的研究对象、指标和实验条件。","claim"));
  box.append(node("p","判断仅覆盖本次核验的材料。请结合研究条件和原文解释证据。","scope"));
  if (data.results.length > 1) {
    const filter = node("select");
    filter.setAttribute("aria-label","筛选逐篇结果");
    filter.add(new Option("显示全部论文","all"));
    for (const [key,label] of Object.entries(names)) if (data.summary.counts[key]) filter.add(new Option(label,key));
    const rows = node("div");
    const select = () => rows.replaceChildren(...data.results.filter(r => filter.value === "all" || keyOf(r) === filter.value).map(paper));
    filter.onchange = select; select(); box.append(filter,rows);
  } else box.append(...data.results.map(paper));
}
async function apiResult(response) {
  const body = await response.text();
  let data;
  try { data = JSON.parse(body); } catch { /* A gateway can return text or HTML. */ }
  if (response.ok && data) return data;
  if (typeof data?.error === "string") throw Error(data.error);
  if (body.trim() === "请先配置站点访问密码。") throw Error("当前部署未读到有效的 SITE_PASSWORD。请设置至少 16 个字符的站点密码并重新部署。");
  if (response.status === 401) throw Error("请使用用户名 team 和此站点的访问密码登录。");
  if (response.status === 403) {
    if (body.trim() === "来源无效") throw Error("云函数拒绝了网页来源。请确认打开的是最新部署链接，并使用同一部署的页面和接口。");
    throw Error("接口返回 HTTP 403，响应中没有应用错误说明。请在 Makers 中打开当前部署的预览链接，并查看该时间的请求日志。");
  }
  if (response.status === 413) throw Error("上传材料过大，请减少本次分析的材料。");
  if (response.status === 503) throw Error("云函数返回 HTTP 503，未提供应用错误说明。请在 Makers 云函数日志中查看本次请求。");
  throw Error("分析接口响应异常（HTTP " + response.status + "），请检查部署及云函数日志。");
}
async function analyze() {
  const understanding = el("understanding").value.trim();
  if (!understanding) throw Error("请写下你对论文的理解。");
  const direct = el("directClaim").checked;
  if (direct && (!/[a-z]/i.test(understanding) || /\p{Script=Han}/u.test(understanding) || understanding.length > 3000))
    throw Error("请填写最多 3000 字符的英文命题，或取消勾选以使用中文理解。");
  const {docs,files} = await prepare();
  progress("正在生成命题、检索相关论文并逐篇核验…");
  const maxBytes = 6_000_000;
  let body, headers;
  if (!textOnly) {
    const fileBytes = [...files.values()].reduce((sum,file) => sum + file.size,0);
    if (fileBytes < maxBytes) {
      const form = new FormData();
      form.set("file",files.get(docs[0].doc_id));
      form.set("user_understanding",understanding);
      if (direct) form.set("claim",understanding);
      form.set("limit","5");
      form.set("documents",JSON.stringify(docs));
      const ids = [];
      for (const [id,file] of files) {
        if (id === docs[0].doc_id) continue;
        ids.push(id); form.append("library_files",file);
      }
      form.set("library_file_ids",JSON.stringify(ids));
      if ((await new Response(form).blob()).size <= maxBytes) body = form;
    }
  }
  if (!body) {
    if (!textVerificationAvailable) throw Error("原文件超过云函数请求限制，请减少材料或使用单篇 PDF 完整核验。");
    body = JSON.stringify({user_understanding:understanding,documents:docs,limit:5,...(direct ? {claim:understanding} : {})});
    if (new Blob([body]).size > maxBytes) throw Error("提取文字超过 6 MB，请减少本次材料。");
    headers = {"content-type":"application/json"};
    progress("正在按提取的文字核验，报告将标出引文和页码。");
  }
  headers = {...headers, "X-Paper-Workspace":"1"};
  const response = await fetch(API_ORIGIN+"/api/analyze",{method:"POST",mode:"cors",credentials:"omit",body,headers,signal:AbortSignal.timeout(360000)});
  const data = await apiResult(response);
  if (!data?.claim || !data.scope || !data.summary?.counts || !Array.isArray(data.results) ||
     !data.results.every(row => ["ok","needs_review","error","provider_unavailable"].includes(row.status) && names[keyOf(row)] && Array.isArray(row.evidence)))
    throw Error("服务返回的报告格式无效，请联系管理员。");
  render(data);
  report = data;
  el("export").disabled = false;
  progress(data.summary.counts.ERROR ? "本次有论文处理失败，可查看逐篇原因并重试。" : "核验记录已生成。");
}
async function run(task) {
  if (busy) return;
  busy = true;
  el("controls").disabled = true;
  el("results").setAttribute("aria-busy","true");
  el("progress").className = "";
  try { await task(); }
  catch (error) {
    const message = error.name === "TimeoutError" ? "等待分析超时，请减少本次材料后重试。" : error.message;
    progress(message);
    el("progress").className = "problem";
  } finally {
    busy = false;
    el("controls").disabled = false;
    el("results").setAttribute("aria-busy","false");
  }
}
function exportReport() {
  if (!report) return;
  const safe = value => String(value ?? "").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;")
    .replace(/([\\*`_\[\]#|])/g,"\\$1");
  const quote = value => safe(value).split(/\r?\n/).map(line => "> " + line).join("\n");
  const lines = ["# 科学论断证据核验报告",report.completed_at,"","## 用户理解",quote(report.user_understanding),"","## 核验命题",quote(report.claim),
    "",scopeText(report),Object.entries(names).map(([k,v]) => v + " " + report.summary.counts[k]).join(" · "),
    "判断仅覆盖本次核验材料。"];
  if (report.claim_note) lines.push(safe(report.claim_note));
  for (const doc of report.scope.unselected || []) lines.push("未入选文献 · " + safe(doc.title) + " · " + safe(doc.doc_id));
  for (const row of report.results) {
    lines.push("","## " + safe(row.title),safe(provenance(row)),"",names[keyOf(row)],quote(row.reason || row.error));
    if (row.source_url) lines.push(safe(row.source_url));
    for (const ev of row.evidence) lines.push("",safe(locationOf(ev)),quote(ev.quote));
    lines.push(...notes(row).map(quote),"",followUp[keyOf(row)]);
  }
  const format = el("format").value;
  const content = format === "json" ? JSON.stringify(report,null,2) : lines.join("\n");
  const url = URL.createObjectURL(new Blob([content],{type:format === "json" ? "application/json" : "text/markdown;charset=utf-8"}));
  const a = document.createElement("a");
  a.href = url; a.download = "论文核验报告-" + report.completed_at.slice(0,10) + "." + format; a.click();
  setTimeout(() => URL.revokeObjectURL(url),1000);
}
el("form").onsubmit = event => {
  event.preventDefault();
  run(async () => {
    resetReport();
    try { await analyze(); }
    catch (error) {
      el("results").replaceChildren(node("h3","本次分析未完成"),node("p",error.message,"problem"));
      throw error;
    }
  });
};
el("preview").onclick = () => run(async () => {
  await prepare();
  el("extract").querySelector("details").open = true;
  progress("已读取材料，可核对提取内容。");
});
for (const id of ["paper","library","ocr"]) el(id).onchange = resetMaterials;
el("understanding").oninput = resetReport;
el("directClaim").onchange = resetReport;
el("export").onclick = exportReport;
async function health() {
  try {
    const response = await fetch(API_ORIGIN+"/api/health",{mode:"cors",credentials:"omit",signal:AbortSignal.timeout(8000)});
    const data = await apiResult(response);
    if (data.full_pdf_url) { el("fullPdf").href=data.full_pdf_url; el("fullPdf").hidden=false; }
    textVerificationAvailable = data.text_verification_configured === true;
    textOnly = textVerificationAvailable && data.pdf_service_configured === false;
    if (data.direct_text_provider === "deepseek") {
      el("workflow").textContent = "检查提取文字在浏览器中完成。点击开始分析后，系统会将你的理解和相关论文文字发给 DeepSeek，核验结果附原文与页码。";
    }
    if (data.english_understanding_only) {
      el("workflow").textContent = "用一句英文写下你的理解。系统按这句话逐篇核验，并列出原文依据。";
      el("understanding").placeholder = "用一句英文描述研究对象、比较条件和结果。";
    }
    el("health").textContent = data.model_configured ? "分析接口已配置" : data.claim_key_needed ?
      "等待后台配置模型密钥 · 可检查提取文字" : "分析服务待配置 · 可检查提取文字";
  } catch (error) { el("health").textContent = "核验后端暂不可达，可先检查提取文字。"; }
}
health();

