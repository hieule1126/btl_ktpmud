import { useEffect, useState } from "react";
import { PdfAttachment } from "./ProductClassification.jsx";
import { api } from "./api.js";
import { cleanText } from "./text.js";

const fmt = value => Number(value).toLocaleString("vi-VN", { maximumFractionDigits: 2 });
const day = value => new Date(value).toLocaleDateString("vi-VN");
const today = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Ho_Chi_Minh", dateStyle: "short" }).format(new Date());
const statuses = { PLANNED: "Chờ kiểm đếm", COUNTED: "Chờ đối chiếu", CONFIRMED: "Đã xác nhận" };
const qualities = { GOOD: "Đạt", POOR: "Kém chất lượng", DAMAGED: "Mất chất lượng" };
const send = (path, body) => api(path, { method: "POST", body: body instanceof FormData ? body : JSON.stringify(body) });

export function StockCard({ products, onOpen }) {
  const [id, setId] = useState("");
  const [start, setStart] = useState(() => today().slice(0, 7) + "-01");
  const [end, setEnd] = useState(today);
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);
  const product = products.find(p => p.id === Number(id)) || products[0];
  const productId = product?.id;
  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    setResult(null);
    setError("");
    if (!productId || !start || !end) return;
    if (end < start) { setError("Ngày kết thúc phải từ ngày bắt đầu trở đi."); return; }
    api("/records/card?" + new URLSearchParams({ productId, start, end }), { signal })
      .then(data => { if (!signal.aborted) setResult(data); })
      .catch(err => { if (!signal.aborted) setError(err.message); });
    return () => controller.abort();
  }, [productId, start, end, version]);
  return <section className="panel table-panel ops">
    <div className="panel-head"><h3>Thẻ kho · BM.SX.01.04</h3><button className="secondary" onClick={() => setVersion(v => v + 1)}>Tải lại</button></div>
    <div className="catalog-filters">
      <label>Sản phẩm<select value={productId || ""} onChange={e => setId(e.target.value)}>
        {products.map(p => <option key={p.id} value={p.id}>{p.sku} · {p.name}</option>)}
      </select></label>
      <label>Từ ngày<input type="date" value={start} onChange={e => setStart(e.target.value)} /></label>
      <label>Đến ngày<input type="date" min={start} value={end} onChange={e => setEnd(e.target.value)} /></label>
    </div>
    {!product && <p className="detail-info">Chưa có sản phẩm.</p>}
    {error && <p role="alert" className="form-error">{error}</p>}
    {product && result && <>
      <p className="detail-info">Đơn vị tính: {cleanText(product.unit)} · Chỉ tính chứng từ đã ghi sổ và số dư ban đầu.</p>
      <div className="table-scroll"><table>
        <thead><tr><th>Ngày ghi sổ</th><th>Chứng từ</th><th>Nhập</th><th>Xuất</th><th>Tồn</th></tr></thead>
        <tbody><tr><td colSpan={4}><strong>Tồn đầu kỳ</strong></td><td>{fmt(result.opening)}</td></tr>
          {result.entries.map((row,i) => <tr key={i}>
            <td>{day(row.booked_at)}</td>
            <td>{row.document_id ? <button className="document-link" onClick={() => onOpen(row.entry_type === "ISSUE" ? "issues" : "receipts", row.document_id)}>{row.code}</button> : "Số dư ban đầu · " + row.code}</td>
            <td>{row.movement > 0 ? fmt(row.movement) : "—"}</td>
            <td>{row.movement < 0 ? fmt(-row.movement) : "—"}</td><td>{fmt(row.balance)}</td>
          </tr>)}
          {!result.entries.length && <tr><td colSpan={5}>Không phát sinh trong kỳ.</td></tr>}
          <tr><td colSpan={4}><strong>Tồn cuối kỳ</strong></td><td><strong>{fmt(result.closing)}</strong></td></tr>
        </tbody>
      </table></div>
    </>}
  </section>;
}

function PlanForm({ products, submit, busy, close }) {
  const [kind, setKind] = useState("PERIODIC");
  return <form className="document-form" onSubmit={e => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const payload = { kind, plannedOn: data.get("date"), team: data.get("team"), reference: data.get("reference"),
      productIds: data.getAll("sku").map(Number) };
    const file = data.get("plan");
    if (!file?.name) return submit("/counts", payload);
    const form = new FormData();
    form.set("data", JSON.stringify(payload));
    form.set("plan", file);
    submit("/counts", form);
  }}>
    <fieldset disabled={busy} className="document-fields">
      <div className="form-grid">
        <label>Hình thức<select value={kind} onChange={e => setKind(e.target.value)}>
          <option value="PERIODIC">Định kỳ · Toàn bộ danh mục</option><option value="ORDER">Theo đơn đặt hàng</option>
        </select></label>
        <label>Ngày kiểm kê<input type="date" name="date" defaultValue={today()} required /></label>
        <label>{kind === "PERIODIC" ? "Số kế hoạch đã được phê duyệt" : "Số đơn hàng"}<input key={kind} name="reference" maxLength={100} required /></label>
        <label>Thành phần kiểm kê<input name="team" maxLength={500} required /></label>
      </div>
      {kind === "PERIODIC" && <label>Kế hoạch đã duyệt (PDF, không bắt buộc, tối đa 5 MB)
        <input type="file" name="plan" accept=".pdf,application/pdf" onChange={e => {
          const file = e.target.files[0];
          e.target.setCustomValidity(file && (file.size > 5 * 1024 * 1024 || !/\.pdf$/i.test(file.name)) ? "Chọn tệp PDF tối đa 5 MB." : "");
        }} />
      </label>}
      {kind === "ORDER" && <fieldset className="document-line ops-products">
        <legend>Chọn sản phẩm theo đơn</legend>
        {products.map(p => <label key={p.id} className="catalog-check"><input type="checkbox" name="sku" value={p.id} />{p.sku} · {p.name}</label>)}
      </fieldset>}
      <div className="form-actions"><button className="primary" disabled={!products.length}>Lưu kế hoạch</button>
        <button type="button" className="secondary" onClick={close}>Hủy</button></div>
    </fieldset>
  </form>;
}

const grades = [["good", "Đạt"], ["poor", "Kém chất lượng"], ["damaged", "Mất chất lượng"]];

function countRow(row) {
  return { ...row, current_qty: row.book_qty ?? row.current_qty, note: row.note ?? "",
    good: row.good_qty ?? "", poor: row.poor_qty ?? 0, damaged: row.damaged_qty ?? 0 };
}

function result(row) {
  const legacy = row.actual_qty != null && row.good_qty == null;
  const complete = grades.every(([key]) => row[key] !== "");
  const actual = legacy ? Math.round(Number(row.actual_qty) * 100)
    : complete ? grades.reduce((sum, [key]) => sum + Math.round(Number(row[key]) * 100), 0) : null;
  return { legacy, actual: actual === null ? null : actual / 100,
    diff: actual === null ? null : (actual - Math.round(Number(row.current_qty) * 100)) / 100 };
}

function CountTable({ lines, edit = false, change, busy }) {
  return <div className="table-scroll"><table className="count-table">
    <thead><tr><th>Sản phẩm</th><th>Tồn sổ</th>
      {grades.map(([key,label]) => <th key={key}>{label}</th>)}
      <th>Thực tế</th><th>Chênh lệch</th><th>Ghi chú</th></tr></thead>
    <tbody>{lines.map(row => {
      const { legacy, actual, diff } = result(row);
      return <tr key={row.product_id}>
        <td>{row.name}<small className="inline-small">{row.sku} · {cleanText(row.unit)}</small></td>
        <td>{fmt(row.current_qty)}</td>
        {legacy ? <td colSpan={3}>Phân loại cũ: {qualities[row.quality] || "Chưa ghi nhận"}</td>
          : grades.map(([key,label]) => <td key={key}>{edit
            ? <input required type="number" min="0" max="999999999999.99" step="0.01" disabled={busy}
                aria-label={label + " " + row.sku} value={row[key]} onChange={e=>change(row.product_id,key,e.target.value)} />
            : row.actual_qty == null ? "—" : fmt(row[key])}</td>)}
        <td><strong>{actual === null ? "—" : fmt(actual)}</strong></td>
        <td className={diff ? "ops-diff" : ""}>{diff === null ? "—" : (diff > 0 ? "+" : "") + fmt(diff)}</td>
        <td>{edit ? <input aria-label={"Ghi chú " + row.sku} disabled={busy} maxLength={500} value={row.note}
          onChange={e=>change(row.product_id,"note",e.target.value)} /> : row.note || "—"}</td>
      </tr>;
    })}</tbody>
  </table></div>;
}

function CountSheet({ plan, rows, history, isManager, submit, busy, close }) {
  const edit = !isManager && plan.status === "PLANNED";
  const confirm = isManager && plan.status === "COUNTED";
  const [lines, setLines] = useState(() => rows.map(countRow));
  const [recount, setRecount] = useState(false);
  const change = (id, key, value) => setLines(old => old.map(row => row.product_id === id ? { ...row, [key]: value } : row));
  const discrepancies = lines.filter(row => result(row).diff);
  const round = plan.round_no;
  const path = "/counts/" + plan.id;
  return <form onSubmit={e => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    if (edit) submit(path + "/count", { round, items: lines.map(row => ({
      productId: row.product_id, book: row.current_qty, good: row.good, poor: row.poor, damaged: row.damaged, note: row.note
    })) });
    else if (confirm && recount) submit(path + "/recount", { round, reason: data.get("reason") });
    else if (confirm) submit(path + "/confirm", { round, conclusion: data.get("conclusion") });
  }}>
    <div className="panel-head"><div><h3>{plan.reference_code} · {statuses[plan.status]} · Lần {round}</h3>
      <p>{day(plan.planned_on)} · Người lập: {plan.planner} · Thành phần: {plan.team}</p>
      {plan.counter && <p>Kiểm đếm: {plan.counter} · {day(plan.counted_at)}</p>}
      {plan.reviewer && <p>Đối chiếu: {plan.reviewer} · {day(plan.confirmed_at)}</p>}
      {plan.plan_filename && <PdfAttachment path={path + "/pdf"} label="Kế hoạch đã duyệt" filename={plan.plan_filename} />}
    </div><button type="button" disabled={busy} className="secondary" onClick={close}>Quay lại</button></div>
    {history.length > 0 && plan.status === "PLANNED" && <p className="detail-info">
      <strong>{history[0].reviewer} yêu cầu kiểm đếm lại toàn bộ kế hoạch. </strong>{history[0].reason}</p>}
    {edit && <p className="detail-info">Nhập số lượng theo từng mức chất lượng. Điền 0 nếu không có hàng ở mức đó. Hệ thống cộng ba mức để tính số thực tế.</p>}
    <p className="detail-info">Chênh lệch = thực tế − tồn sổ. Lưu biên bản không thay đổi số lượng hàng trong kho.</p>
    <CountTable {...{lines, edit, change, busy}} />
    <div className="ops-footer">
      {discrepancies.length > 0 && <p className="ops-diff">{discrepancies.length} sản phẩm lệch tồn. Ghi nhận nguyên nhân và báo cáo cấp trên để xử lý.</p>}
      {plan.conclusion && <p>Kết luận: {plan.conclusion}</p>}
      {edit && <button className="primary" disabled={busy || !lines.length}>Gửi kết quả kiểm đếm</button>}
      {confirm && <>
        <label hidden={recount} style={recount ? {display:"none"} : undefined}>Kết luận đối chiếu
          <textarea name="conclusion" required={!recount} maxLength={1000} disabled={busy || recount} /></label>
        {recount && <label>Lý do yêu cầu kiểm đếm lại toàn bộ kế hoạch
          <textarea name="reason" required maxLength={1000} disabled={busy} /></label>}
        <div className="form-actions">
          <button type="button" className="secondary" disabled={busy} onClick={() => setRecount(!recount)}>
            {recount ? "Hủy yêu cầu" : "Yêu cầu kiểm đếm lại"}</button>
          <button className="primary" disabled={busy || !lines.length}>{recount ? "Gửi yêu cầu kiểm đếm lại" : "Xác nhận biên bản"}</button>
        </div>
      </>}
      {history.length > 0 && <h3>Lịch sử kiểm đếm</h3>}
      {history.map(prev => <details className="count-history" key={prev.round_no}>
        <summary>Lần {prev.round_no} · {prev.counter} · {new Date(prev.counted_at).toLocaleString("vi-VN")}</summary>
        <p>{prev.reviewer} yêu cầu đếm lại lúc {new Date(prev.requested_at).toLocaleString("vi-VN")} · {prev.reason}</p>
        <CountTable lines={prev.items.map(countRow)} />
      </details>)}
    </div>
  </form>;
}

export function Counts({ products, isManager, notify }) {
  const [plans,setPlans] = useState([]);
  const [sheet,setSheet] = useState(null);
  const [creating,setCreating] = useState(false);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [version,refresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    api("/counts",{signal:controller.signal}).then(setPlans).catch(err => { if (!controller.signal.aborted) setError(err.message); });
    return () => controller.abort();
  },[version]);
  function close() {
    setCreating(false); setSheet(null); setError(""); refresh(v => v+1);
  }
  async function submit(path,body) {
    if (busy) return;
    setBusy(true); setError("");
    try {
      const result = await send(path,body);
      notify(result.message); close();
    } catch(err) { setError(err.message); }
    finally { setBusy(false); }
  }
  async function open(plan) {
    setBusy(true); setError("");
    try {
      const [rows,history] = await Promise.all([api("/counts/"+plan.id),api("/counts/"+plan.id+"/history")]);
      setSheet({plan, rows, history});
    }
    catch(err) { setError(err.message); }
    finally { setBusy(false); }
  }
  return <section className="panel table-panel ops">
    {error && <p role="alert" className="form-error">{error}</p>}
    {sheet ? <CountSheet {...sheet} {...{isManager,submit,busy,close}} /> : <>
      <div className="panel-head"><div><h3>Kế hoạch và biên bản</h3><p>{isManager ? "Lập kế hoạch và xác nhận kết quả đối chiếu" : "Mở kế hoạch để ghi số lượng và chất lượng thực tế"}</p></div>
        <div className="ops-controls"><button className="secondary" disabled={busy || creating} onClick={close}>Tải lại</button>
          {isManager && !creating && <button className="primary" disabled={busy} onClick={()=>setCreating(true)}>+ Lập kế hoạch</button>}</div>
      </div>
      {creating && <PlanForm {...{products,submit,busy,close}} />}
      <div className="table-scroll"><table><thead><tr><th>Kế hoạch / Đơn hàng</th><th>Hình thức</th><th>Ngày kiểm kê</th><th>Sản phẩm</th><th>Người lập</th><th>Trạng thái</th></tr></thead>
        <tbody>{plans.map(plan=><tr key={plan.id}>
          <td><button className="document-link" disabled={busy || creating} onClick={()=>open(plan)}>{plan.reference_code}</button></td>
          <td>{plan.kind==="ORDER" ? "Theo đơn hàng" : "Định kỳ"}</td><td>{day(plan.planned_on)}</td><td>{plan.line_count}</td>
          <td>{plan.planner}</td><td>{statuses[plan.status]}{plan.round_no > 1 && " · Lần " + plan.round_no}</td>
        </tr>)}</tbody></table></div>
      {!plans.length && <p className="detail-info">Chưa có kế hoạch kiểm kê.</p>}
    </>}
  </section>;
}
