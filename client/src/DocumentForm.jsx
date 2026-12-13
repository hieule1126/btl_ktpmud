import { useRef, useState } from "react";
import { api } from "./api.js";
import { CatalogOptions, sourceTypes } from "./ProductClassification.jsx";
import { storageTypes } from "./storage.js";
import { cleanText } from "./text.js";

const blankLine = () => ({ key: crypto.randomUUID(), productId: "", quantity: "1", batchCode: "", expiryDate: "",
  storageType: "DRY", temperatureMin: "", temperatureMax: "", storageNote: "" });

function PdfInput({ label, onChange, required = true }) {
  return <label className="sds-file-input">{label} (PDF, tối đa 5 MB)
    <input type="file" required={required} accept=".pdf,application/pdf" onChange={e => onChange(e.target.files[0])} />
  </label>;
}

export default function DocumentForm({ isReceipt, products, onSaved, onCancel }) {
  const [form, setForm] = useState({ sourceType: "", directorApproval: null, supplierDocument: null, partner: "", note: "", reference: "" });
  const external = form.sourceType === "SUPPLIER";
  const [items, setItems] = useState(() => [blankLine()]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submitting = useRef(false);
  const attempt = useRef(null);
  const update = (key, field, value) => setItems(rows => rows.map(row => row.key === key ? { ...row, [field]: value } : row));
  const submit = async event => {
    event.preventDefault();
    if (submitting.current) return;
    setError("");
    for (const [index, item] of items.entries()) {
      if (!products.some(product => product.id === Number(item.productId)) || !/^\d+(\.\d{1,2})?$/.test(String(item.quantity))
          || Number(item.quantity) <= 0 || Number(item.quantity) > 9999999999.99) {
        setError(`Dòng ${index + 1}: Chọn sản phẩm và nhập số lượng lớn hơn 0, tối đa 2 chữ số thập phân.`);
        return;
      }
      if (isReceipt && !item.batchCode.trim()) {
        setError(`Dòng ${index + 1}: Nhập mã lô.`);
        return;
      }
    }
    const payload = {
      ...(isReceipt ? { supplier: form.partner.trim(), sourceType: form.sourceType, supplierDocumentKind: form.supplierDocument ? "PRODUCT_INFO" : null } : { requestedBy: form.partner.trim() }),
      ...(!isReceipt && { reference: form.reference.trim() }),
      note: form.note.trim(),
      items: items.map(item => ({ productId: Number(item.productId), quantity: Number(item.quantity),
        ...(isReceipt ? { batchCode: item.batchCode.trim(), expiryDate: item.expiryDate,
          storageType: item.storageType, temperatureMin: item.temperatureMin, temperatureMax: item.temperatureMax,
          storageNote: item.storageNote.trim() } : {}) }))
    };
    const files = [];
    if (isReceipt) {
      files.push(["directorApproval", form.directorApproval]);
      if (external || form.supplierDocument) files.push(["supplierDocument", form.supplierDocument]);
      if (files.some(([, file]) => !file || file.size > 5 * 1024 * 1024 || !/\.pdf$/i.test(file.name))) {
        setError("Mỗi tệp phải là PDF tối đa 5 MB.");
        return;
      }
    }
    const serialized = JSON.stringify(payload);
    // Retry an unchanged submission with the same key, including after a lost response.
    if (attempt.current?.serialized !== serialized || files.length !== attempt.current.files.length || files.some(([, file], i) => file !== attempt.current.files[i][1])) {
      attempt.current = { serialized, files, key: crypto.randomUUID() };
    }
    submitting.current = true;
    setBusy(true);
    try {
      let body = JSON.stringify({ ...payload, requestKey: attempt.current.key });
      if (files.length) {
        const upload = new FormData();
        upload.append("data", body);
        files.forEach(([field, file]) => upload.append(field, file));
        body = upload;
      }
      const result = await api(`/warehouse/${isReceipt ? "receipts" : "issues"}`, {
        method: "POST", body
      });
      await onSaved(result);
    } catch (err) { setError(err.message); }
    finally { submitting.current = false; setBusy(false); }
  };
  return <form className="document-form" onSubmit={submit} aria-busy={busy}>
    <h3>Lập {isReceipt ? "yêu cầu nhập kho" : "đề nghị xuất kho"}</h3>
    {error && <p className="form-error" role="alert">{error}</p>}
    <fieldset className="document-fields" disabled={busy}>
      <div className="form-grid">
        {isReceipt && <label>Nguồn hàng<select required value={form.sourceType} onChange={e =>
          setForm({ ...form, sourceType: e.target.value, partner: "" })}>
          <option value="">Chọn nguồn hàng</option><CatalogOptions labels={sourceTypes} />
        </select></label>}
        <label>{!isReceipt ? "Bộ phận yêu cầu" : external ? "Tên nhà cung cấp" : form.sourceType ? "Bộ phận sản xuất" : "Đơn vị giao hàng hoặc sản xuất"}<input maxLength={180} required value={form.partner} onChange={e => setForm({ ...form, partner: e.target.value })} /></label>
        {isReceipt && <>
          <PdfInput label="Văn bản đồng ý nhập kho của giám đốc" onChange={directorApproval => setForm({ ...form, directorApproval })} />
          <PdfInput label={external ? "Thông tin sản phẩm" : "Thông tin sản phẩm (nếu có)"} required={external} onChange={supplierDocument => setForm({ ...form, supplierDocument })} />
        </>}
        {!isReceipt && <label>Số phiếu đề nghị đã duyệt (BM.SX.01.02)
          <input maxLength={100} required value={form.reference} onChange={e => setForm({ ...form, reference: e.target.value })} />
        </label>}
        <label className="wide">Ghi chú<input maxLength={5000} value={form.note} onChange={e => setForm({ ...form, note: e.target.value })} /></label>
      </div>
      <p className="document-rule">{isReceipt
        ? "Đính kèm hồ sơ chung cho cả yêu cầu. Ghi điều kiện bảo quản cho từng dòng hàng. Quản lý kho sẽ chỉ định vị trí sau khi kiểm tra thực tế."
        : "Sau khi lập phiếu, hệ thống đề xuất lô cho từng sản phẩm. Hàng có hạn dùng xuất theo FEFO, hàng không ghi hạn xếp sau theo FIFO."}</p>
      {items.map((item, index) => {
        const change = (field, value) => update(item.key, field, value);
        return <fieldset className="document-line" key={item.key}>
          <legend>Dòng hàng {index + 1}</legend>
          <div className="form-grid">
            <label>Sản phẩm<select aria-label="Sản phẩm" required value={item.productId} onChange={e => update(item.key, "productId", e.target.value)}>
              <option value="">Chọn sản phẩm</option>{products.map(p => <option key={p.id} value={p.id}>{p.sku} — {p.name} ({cleanText(p.unit)})</option>)}
            </select></label>
            <label>Số lượng<input type="number" min="0.01" max="9999999999.99" step="0.01" required value={item.quantity} onChange={e => update(item.key, "quantity", e.target.value)} /></label>
            {isReceipt && <>
              <label>Mã lô<input maxLength={80} required value={item.batchCode} onChange={e => update(item.key, "batchCode", e.target.value)} /></label>
              <label>Hạn sử dụng (nếu có)<input type="date" value={item.expiryDate} onChange={e => update(item.key, "expiryDate", e.target.value)} /></label>
              <label>Chế độ bảo quản<select value={item.storageType} onChange={e => change("storageType", e.target.value)}>
                <CatalogOptions labels={storageTypes} />
              </select></label>
              {item.storageType === "TEMPERATURE_CONTROLLED" && <>
                <label>Nhiệt độ tối thiểu (°C)<input type="number" step="0.01" min="-999.99" max="999.99" required value={item.temperatureMin} onChange={e => change("temperatureMin", e.target.value)} /></label>
                <label>Nhiệt độ tối đa (°C)<input type="number" step="0.01" min={item.temperatureMin || "-999.99"} max="999.99" required value={item.temperatureMax} onChange={e => change("temperatureMax", e.target.value)} /></label>
              </>}
              <label className="wide">Yêu cầu bảo quản khác (nếu có)
                <input maxLength={500} value={item.storageNote} placeholder="Ví dụ: chống tĩnh điện, giữ nguyên niêm phong" onChange={e => change("storageNote", e.target.value)} />
              </label>
            </>}
          </div>
          <button type="button" className="secondary danger" disabled={items.length === 1} onClick={() => setItems(rows => rows.filter(row => row.key !== item.key))}>Xóa dòng {index + 1}</button>
        </fieldset>;
      })}
      <button type="button" className="secondary" disabled={items.length >= 100} onClick={() => setItems(rows => [...rows, blankLine()])}>+ Thêm dòng sản phẩm</button>
      <div className="form-actions"><button className="primary" disabled={!products.length}>{busy ? "Đang gửi…" : `Gửi kiểm tra (${items.length} dòng)`}</button><button type="button" className="secondary" onClick={onCancel}>Hủy</button></div>
    </fieldset>
  </form>;
}
