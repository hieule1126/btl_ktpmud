
import { useEffect, useRef, useState } from "react";
import { api } from "./api.js";
import { cleanText } from "./text.js";
import { SourceSummary, StorageSummary } from "./ProductClassification.jsx";

const number = value => new Intl.NumberFormat("vi-VN").format(Number(value || 0));
const date = value => value ? new Intl.DateTimeFormat("vi-VN").format(new Date(value)) : "—";
export const documentStatuses = { PENDING: "Chờ kiểm tra", READY: "Chờ nhập / giao hàng", APPROVED: "Đã ghi sổ", REJECTED: "Đã từ chối" };

export default function DocumentDetail({ kind, id, isManager, onBack, onDone }) {
  const [document, setDocument] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);
  const [checkReference, setCheckReference] = useState("");
  const [requestReference, setRequestReference] = useState("");
  const [rejectionReason, setRejectionReason] = useState("");
  const [receiver, setReceiver] = useState("");
  const [locations, setLocations] = useState({});
  const locationFor = item => item.existing_location ?? locations[item.location_group ?? item.id] ?? "";
  const [confirmed, setConfirmed] = useState(false);
  const submitting = useRef(false);
  const isReceipt = kind === "receipts";

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setConfirmed(false);
    setLocations({});
    api(`/warehouse/${kind}/${id}`, { signal: controller.signal })
      .then(data => { if (!controller.signal.aborted) setDocument(data); })
      .catch(err => { if (!controller.signal.aborted) { setDocument(null); setError(err.message); } })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [kind, id, version]);

  const decide = async action => {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await api(`/warehouse/${kind}/${id}/${action}`, {
        method: "POST", body: JSON.stringify({
          reviewToken: document.review_token, confirmed,
          ...(action === "review" && isReceipt && {
            locations: document.items.map(item => ({ itemId: item.id, location: locationFor(item).trim() }))
          }),
          ...(action === "reject" && { reason: rejectionReason }),
          ...(action === "review" && { checkReference, ...(!isReceipt && { reference: requestReference }) }),
          ...(action === "approve" && !isReceipt && { receiver })
        })
      });
      await onDone(result.message);
    } catch (err) {
      setError(err.message);
      setVersion(value => value + 1);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };

  const pending = document?.status === "PENDING";
  const ready = document?.status === "READY";
  const inProgress = pending || ready;
  const isRequest = pending || (document?.status === "REJECTED" && !document.reviewed_at);
  const title = isReceipt
    ? (isRequest ? "Yêu cầu nhập kho" : "Phiếu nhập kho")
    : (isRequest ? "Đề nghị xuất kho" : "Phiếu xuất kho BM.SX.01.05");
  const action = pending ? "review" : "approve";
  const canAct = pending ? isManager : ready && !isManager;
  const actionLabel = pending ? "Xác nhận đã kiểm tra" : isReceipt ? "Ghi nhận nhập kho" : "Ghi nhận giao hàng";
  const referenceLabel = "Số phiếu đề nghị BM.SX.01.02";
  const checkLabel = isReceipt ? "Số biên bản kiểm tra đã ký" : "Số phiếu lĩnh vật tư BM.SX.01.06";
  const confirmation = pending
    ? isReceipt ? "Đã kiểm tra ý kiến của giám đốc, đối chiếu chứng từ và kết quả kiểm tra kỹ thuật. Vị trí đã chọn đáp ứng yêu cầu bảo quản của từng dòng hàng."
      : "Phiếu đề nghị đã được duyệt, tồn kho đủ và phiếu xuất đã được lập."
    : isReceipt ? "Đã sắp hàng đúng vị trí và nhập theo phiếu có đầy đủ chữ ký."
      : "Người nhận đã kiểm tra quy cách, số lượng, chất lượng và ký nhận.";
  const assigning = isReceipt && pending && isManager;
  const missingLocation = assigning && document.items.some(item => !locationFor(item).trim());
  const missingFields = pending ? missingLocation || !checkReference.trim() || (!isReceipt && !document?.reference_code && !requestReference.trim())
    : !isReceipt && !receiver.trim();

  return <section className="panel document-detail" aria-busy={loading || busy}>
    <div className="panel-head detail-heading">
      <div><h2>{title}</h2><p>{document?.code}</p></div>
      <div className="detail-controls">
        <button className="secondary" disabled={busy || loading} onClick={() => { setError(""); setVersion(value => value + 1); }}>Tải lại</button>
        <button className="secondary" disabled={busy} onClick={onBack}>Quay lại</button>
      </div>
    </div>
    {error && <div className="toast error" role="alert">{error}</div>}
    {loading && <p role="status">Đang tải chi tiết phiếu…</p>}
    {!loading && document && <>
      {document.validation_error && <p className="form-error" role="alert">{document.validation_error}</p>}
      <dl className="document-meta">
        <div><dt>Trạng thái</dt><dd><span className={`status ${document.status.toLowerCase()}`}>{documentStatuses[document.status]}</span></dd></div>
        <div><dt>Người lập</dt><dd>{document.creator_name}</dd></div>
        <div><dt>Ngày tạo</dt><dd>{date(document.created_at)}</dd></div>
        {isReceipt ? <div><dt>Nguồn hàng và hồ sơ</dt><dd><SourceSummary product={document} /></dd></div>
          : <div><dt>Bộ phận yêu cầu</dt><dd>{document.requested_by || "—"}</dd></div>}
        {!isReceipt && document.reference_code && <div><dt>{referenceLabel}</dt><dd>{document.reference_code}</dd></div>}
        {!isReceipt && <div><dt>Phương án xuất</dt><dd>{document.strategy === "AUTO" ? "Tự động theo sản phẩm" : document.strategy}</dd></div>}
        {document.reviewed_at && <>
          <div><dt>Kiểm tra bởi</dt><dd>{document.reviewer_name} · {date(document.reviewed_at)}</dd></div>
          <div><dt>{checkLabel}</dt><dd>{isReceipt ? document.inspection_reference : document.issue_slip_reference}</dd></div>
        </>}
        {document.approved_at && <div><dt>Người xử lý</dt><dd>{document.approver_name} · {date(document.approved_at)}</dd></div>}
        {document.receiver_name && <div><dt>Người ký nhận</dt><dd>{document.receiver_name}</dd></div>}
        {document.note && <div className="document-note"><dt>Ghi chú</dt><dd>{document.note}</dd></div>}
        {document.rejection_reason && <div className="document-note"><dt>Lý do từ chối</dt><dd>{document.rejection_reason}</dd></div>}
        {document.adjustment && <div className="document-note"><dt>Lý do điều chỉnh lô</dt><dd>{document.adjustment.reason} · {document.adjustment.adjusted_by_name}</dd></div>}
      </dl>

      {ready && isManager && <p className="detail-info">Đã kiểm tra. Thủ kho xác nhận giao nhận bằng tài khoản nhân viên kho.</p>}
      {pending && !isManager && <p className="detail-info">Đang chờ quản lý kho kiểm tra chứng từ và xác nhận.</p>}
      {isReceipt && pending && !document.director_filename && <p className="form-error">Yêu cầu cũ chưa có văn bản đồng ý nhập kho. Cần đối chiếu bản giấy trước khi xác nhận.</p>}
      {isReceipt && document.status === "REJECTED" && <p className="detail-info">Nếu hàng không đạt, liên hệ bên giao để xử lý trước khi lập lại yêu cầu.</p>}
      {isReceipt && pending && isManager && <p className="detail-info">
        Kiểm tra sức chứa và điều kiện bảo quản trước khi chỉ định vị trí. Lô đã có giữ nguyên vị trí. Nếu có dòng không đáp ứng, từ chối toàn bộ phiếu và ghi lý do, không cần nhập vị trí.
      </p>}
      {!isReceipt && inProgress && <p className="detail-info">
        {document.strategy === "FIFO" ? "Ưu tiên lượt nhập trước."
          : "Sản phẩm có lô ghi hạn dùng được xuất theo FEFO, ưu tiên hạn gần nhất. Các lô cùng hạn hoặc không ghi hạn được xếp theo FIFO."}
        {" "}Phương án dưới đây chưa giữ hàng. Hệ thống kiểm tra lại trước khi ghi sổ.
      </p>}
      {!isReceipt && inProgress && !document.can_approve && <p className="form-error" role="alert">Tồn khả dụng chưa đủ. Kiểm tra số thiếu và báo lại bộ phận yêu cầu trước khi xuất.</p>}
      <h3 className="detail-section-title">Các dòng hàng ({document.items.length})</h3>
      {isReceipt ? <div className="table-scroll"><table>
        <thead><tr><th>Sản phẩm</th><th>Số lượng nhập</th><th>Mã lô</th><th>Hạn sử dụng</th><th>Vị trí</th><th>Yêu cầu bảo quản</th></tr></thead>
        <tbody>{document.items.map(item => <tr key={item.id}>
          <td><strong>{item.product_name}</strong><small className="inline-small">{item.sku}</small></td>
          <td>{number(item.quantity)} {cleanText(item.unit)}</td>
          <td><code>{item.batch_code}</code></td><td>{date(item.expiry_date)}</td>
          <td>{assigning ? (item.existing_location
            ? <><strong>{item.existing_location}</strong><small className="inline-small">Vị trí lô hiện có</small></>
            : <input className="receipt-location" aria-label={`Vị trí ${item.sku} lô ${item.batch_code}`}
                required maxLength={80} disabled={busy} value={locationFor(item)} placeholder="Nhập vị trí"
                onChange={e => {
                  const value = e.target.value;
                  setLocations(prev => ({ ...prev, [item.location_group ?? item.id]: value }));
                  setConfirmed(false);
                }} />)
            : pending ? "Chờ quản lý chỉ định" : item.location || "Chưa chỉ định"}</td>
          <td><StorageSummary product={item} /></td>
        </tr>)}</tbody>
      </table></div> : <div className="issue-detail-items">{document.items.map(item => <article className="issue-detail-item" key={item.id}>
        <h4>{item.sku} · {item.product_name}</h4>
        {item.allocation_method && <p className="allocation-rule">
          {inProgress ? "Đề xuất" : "Đã xuất"} · {item.allocation_method === "FEFO" ? "FEFO – Hết hạn trước, xuất trước" : "FIFO – Nhập trước, xuất trước"}
        </p>}
        <div className="line-quantities">
          <span>Yêu cầu <strong>{number(item.quantity)} {cleanText(item.unit)}</strong></span>
          {inProgress && <><span>Khả dụng <strong>{number(item.available_quantity)}</strong></span>
            <span className={item.shortage_quantity > 0 ? "shortage" : ""}>Còn thiếu <strong>{number(item.shortage_quantity)}</strong></span></>}
        </div>
        {item.allocations.length > 0 && <div className="table-scroll"><table>
          <thead><tr><th>Mã lô</th><th>Lượt nhập</th><th>Ngày nhập</th><th>Vị trí</th><th>Hạn sử dụng</th><th>{inProgress ? "Đề xuất lấy" : "Số lượng xuất"}</th></tr></thead>
          <tbody>{item.allocations.map(allocation => <tr key={allocation.batch_id}>
            <td><code>{allocation.batch_code}</code></td><td>#{allocation.batch_id}</td><td>{date(allocation.received_at)}</td>
            <td>{allocation.location}</td><td>{date(allocation.expiry_date)}</td><td>{number(allocation.quantity)} {cleanText(item.unit)}</td>
          </tr>)}</tbody>
        </table></div>}
      </article>)}</div>}

      {document.history?.length > 0 && <section className="document-log">
        <h3 className="detail-section-title">Lịch sử xử lý phiếu</h3>
        <ol>{document.history.map(event => <li key={event.id}>
          <strong>{event.previous_status ? documentStatuses[event.previous_status] + " → " : "Lập phiếu · "}{documentStatuses[event.new_status]}</strong>
          <span>{event.actor_name} · {new Date(event.changed_at).toLocaleString("vi-VN")}</span>
          {event.reason && <p>Lý do từ chối: {event.reason}</p>}
        </li>)}</ol>
      </section>}
      {canAct && <div className="detail-decision">
        <div className="form-grid">
          {pending && !isReceipt && !document.reference_code && <label>{referenceLabel}<input required maxLength={100} disabled={busy} value={requestReference} onChange={e => setRequestReference(e.target.value)} /></label>}
          {pending && <label>{checkLabel}<input required maxLength={100} disabled={busy} value={checkReference} onChange={e => setCheckReference(e.target.value)} /></label>}
          {ready && !isReceipt && <label>Họ tên người ký nhận<input required maxLength={180} disabled={busy} value={receiver} onChange={e => setReceiver(e.target.value)} /></label>}
        </div>
        {missingLocation && <p className="detail-info">Cần điền vị trí cho tất cả dòng hàng để xác nhận kiểm tra.</p>}
        <label className="catalog-check"><input type="checkbox" checked={confirmed} disabled={busy || missingLocation} onChange={e => setConfirmed(e.target.checked)} />{confirmation}</label>
        <button className="primary" disabled={busy || !document.can_approve || !confirmed || missingFields} onClick={() => decide(action)}>{busy ? "Đang xử lý…" : actionLabel}</button>
      </div>}
      {inProgress && isManager && <div className="detail-decision">
        <label>Lý do từ chối<textarea maxLength={1000} disabled={busy} value={rejectionReason} onChange={e => setRejectionReason(e.target.value)} rows={2} /></label>
        <button className="secondary danger" disabled={busy || !rejectionReason.trim()} onClick={() => decide("reject")}>Từ chối phiếu</button>
      </div>}
    </>}
  </section>;
}
