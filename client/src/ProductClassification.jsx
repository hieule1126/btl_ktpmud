import { useState } from "react";
import { api, downloadPdf } from "./api.js";
import { productGroups, storageTypes } from "./storage.js";
import { cleanText } from "./text.js";

const degrees = new Intl.NumberFormat("vi-VN");
export const sourceTypes = { IN_HOUSE: "Handan tự sản xuất", SUPPLIER: "Nhà cung cấp" };
export const supplierDocumentKinds = { PRODUCT_INFO: "Thông tin sản phẩm", LEGAL: "Giấy tờ pháp lý" };

export function CatalogOptions({ labels }) {
  return Object.entries(labels).map(([value, label]) => <option key={value} value={value}>{label}</option>);
}

function ProductAttachment({ receiptId, productId, filename, attachment = "sds", label = "SDS" }) {
  return <PdfAttachment path={`/catalog/${receiptId ? "receipts" : "products"}/${receiptId || productId}/${attachment}`} filename={filename} label={label} />;
}

export function PdfAttachment({ path, filename, label }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function open() {
    setError("");
    const preview = window.open("about:blank", "_blank");
    if (!preview) {
      setError("Cho phép trình duyệt mở tab mới để xem PDF.");
      return;
    }
    preview.opener = null;
    setLoading(true);
    try {
      const pdf = await downloadPdf(path);
      if (preview.closed) return;
      const url = URL.createObjectURL(pdf);
      preview.location.replace(url);
      window.setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (err) {
      preview.close();
      setError(err.message);
    } finally { setLoading(false); }
  }

  return <div className="sds-attachment">
    <button className="document-link" type="button" disabled={loading} onClick={open} title={filename}>
      {loading ? "Đang mở PDF…" : `${label} (PDF)`}
    </button>
    <small>{filename}</small>
    {error && <small className="form-error" role="alert">{error}</small>}
  </div>;
}

export function SourceSummary({ product }) {
  const type = product.source_type || product.legacy_source;
  const filename = product.source_type ? product.supplier_document_filename : product.legacy_filename;
  const kind = product.source_type ? product.supplier_document_kind : product.legacy_kind;
  return <div className="storage-summary">
    <strong>{sourceTypes[type] || "Chưa xác định nguồn hàng"}</strong>
    <small>{product.supplier || product.supplier_name || product.legacy_supplier}</small>
    {product.director_filename && <ProductAttachment receiptId={product.receipt_id ?? product.id} filename={product.director_filename}
      attachment="director" label="Văn bản đồng ý nhập kho của giám đốc" />}
    {filename && <ProductAttachment filename={filename}
      receiptId={product.source_type && (product.receipt_id ?? product.id)} productId={product.product_id}
      attachment="supplier-document" label={supplierDocumentKinds[kind]} />}
  </div>;
}

export function StorageSummary({ product }) {
  const { storage_type: type, temperature_min: minimum, temperature_max: maximum, keep_packaging: keepPackaging,
    follow_sds: followSds, sds_filename: filename, storage_pending: pending } = product;
  const hasRange = type === "TEMPERATURE_CONTROLLED" && minimum != null && maximum != null;
  return <div className="storage-summary">
    <strong>{storageTypes[type] || "Chưa xác định chế độ"}{hasRange && ` (${degrees.format(minimum)} đến ${degrees.format(maximum)} °C)`}</strong>
    {pending !== 0 && pending !== false && <span className="status pending">Hồ sơ bảo quản chờ xác minh</span>}
    {product.storage_note && <small>{product.storage_note}</small>}
    {keepPackaging ? <small>Giữ nguyên niêm phong</small> : null}
    {followSds ? (filename
      ? <ProductAttachment receiptId={product.storage_item_id} productId={product.product_id} filename={filename} />
      : <small>Lưu theo SDS · Chưa đính kèm PDF</small>) : null}
  </div>;
}

export function ProductEditor({ product, onSaved, onCancel }) {
  const [form, setForm] = useState({ sku: "", name: "", unit: "cái", minimumStock: 0 });
  const [description, setDescription] = useState(product?.description ?? "");
  const [profile, setProfile] = useState(() => ({
    productGroup: product?.product_group ?? "", isEsd: Boolean(product?.is_esd),
  }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const setField = (field, value) => setForm(previous => ({ ...previous, [field]: value }));
  const setProfileField = (field, value) => setProfile(previous => ({ ...previous, [field]: value }));
  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    setError("");
    setBusy(true);
    try {
      const data = product ? { ...profile, description } : { ...form, description, unit: cleanText(form.unit), classification: profile };
      const path = product ? `/catalog/products/${product.id}/classification` : "/catalog/products";
      const body = JSON.stringify(data);
      const result = await api(path, { method: product ? "PATCH" : "POST", body });
      await onSaved(result.message);
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  return <form className="document-form product-editor" onSubmit={submit} aria-busy={busy}>
    <h3>{product ? `Phân loại ${product.sku} — ${product.name}` : "Thêm sản phẩm"}</h3>
    {error && <p className="form-error" role="alert">{error}</p>}
    <fieldset className="document-fields" disabled={busy}>
      {!product && <div className="form-grid">
        <label>Mã sản phẩm<input autoFocus required maxLength={50} value={form.sku} onChange={e => setField("sku", e.target.value)} /></label>
        <label>Tên sản phẩm<input required maxLength={180} value={form.name} onChange={e => setField("name", e.target.value)} /></label>
        <label>Đơn vị tính<input required maxLength={30} value={form.unit} onChange={e => setField("unit", e.target.value)} /></label>
        <label>Tồn tối thiểu<input type="number" min="0" step="0.01" max="9999999999.99" required value={form.minimumStock} onChange={e => setField("minimumStock", e.target.value)} /></label>
      </div>}
      <label>Mô tả sản phẩm (nếu có)<input maxLength={1000} value={description} onChange={e => setDescription(e.target.value)} /></label>
      <fieldset className="document-line">
        <legend>Nhóm và đặc tính</legend>
        <div className="form-grid">
          <label>Nhóm sản phẩm<select aria-label="Nhóm sản phẩm" autoFocus={Boolean(product)} required value={profile.productGroup} onChange={e => setProfileField("productGroup", e.target.value)}>
            <option value="">Chọn nhóm sản phẩm</option><CatalogOptions labels={productGroups} />
          </select></label>
        </div>
      </fieldset>
      <div className="form-actions">
        <button className="primary" disabled={busy}>{busy ? "Đang lưu…" : "Lưu"}</button>
        <button className="secondary" type="button" onClick={onCancel}>Hủy</button>
      </div>
    </fieldset>
  </form>;
}
