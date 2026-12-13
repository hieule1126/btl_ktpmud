import { createHash } from "node:crypto";
import { raw } from "express";

const maximumSize = 5 * 1024 * 1024;
export const parseReceiptUpload = raw({ type: "multipart/form-data", limit: "32mb" });

export async function readReceipt(req, label = "phiếu nhập") {
  if (!req.is?.("multipart/form-data")) return { data: req.body };
  try {
    const form = await new Response(req.body, { headers: { "Content-Type": req.get("Content-Type") } }).formData();
    return { data: JSON.parse(form.get("data")), form };
  } catch {
    throw new Error(`Không đọc được ${label} và tệp đính kèm.`);
  }
}

export async function attachment(form, field, column, label, required) {
  const file = form && await readPdf(form, field, label);
  if (!file && !required) return {};
  if (!file) throw new Error(`Đính kèm PDF cho ${label}.`);
  if (!required) throw new Error(`Tệp ${label} không phù hợp với lựa chọn trên phiếu.`);
  return {
    [column + "_filename"]: file.filename,
    [column + "_sha256"]: createHash("sha256").update(file.pdf).digest("hex"),
    [column + "_pdf"]: file.pdf
  };
}

export async function readPdf(form, field, label) {
  const files = form.getAll(field);
  if (files.length === 0) return null;
  if (files.length !== 1 || typeof files[0] === "string") throw new Error(`Chọn một tệp ${label} định dạng PDF.`);

  const [file] = files;
  const filename = file.name.replaceAll("\\", "/").split("/").at(-1).trim();
  if (!/\.pdf$/i.test(filename) || /[\p{Cc}]/u.test(filename) || filename.length > 180) {
    throw new Error(`Tệp ${label} phải có tên hợp lệ và đuôi .pdf.`);
  }
  if (file.size > maximumSize) throw new Error(`Tệp ${label} tối đa 5 MB.`);
  const pdf = Buffer.from(await file.arrayBuffer());
  if (!/^%PDF-\d\.\d[\r\n]/.test(pdf.subarray(0, 10).toString("latin1"))
    || !/%%EOF[\x00\t\n\f\r ]*$/.test(pdf.subarray(-1024).toString("latin1"))) {
    throw new Error(`Tệp ${label} không phải PDF hợp lệ hoặc chưa tải lên đầy đủ.`);
  }
  return { filename, pdf };
}
