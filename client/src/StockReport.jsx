import { useEffect, useState } from "react";
import { api } from "./api.js";
import { cleanText } from "./text.js";

const number = new Intl.NumberFormat("vi-VN");
const dateInput = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Ho_Chi_Minh", dateStyle: "short" });

export default function StockReport() {
  const [period, setPeriod] = useState(() => {
    const today = dateInput.format(new Date());
    return { start: `${today.slice(0, 7)}-01`, end: today };
  });
  const [submitted, setSubmitted] = useState(period);
  const [rows, setRows] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    setRows(null);
    setError("");
    api(`/records/report?${new URLSearchParams(submitted)}`, { signal: controller.signal })
      .then(values => { if (!controller.signal.aborted) setRows(values); })
      .catch(err => { if (!controller.signal.aborted) setError(err.message); });
    return () => controller.abort();
  }, [submitted]);

  return <section className="panel table-panel" aria-busy={!rows && !error}>
    <div className="panel-head"><div><h3>Nhập, xuất và tồn theo kỳ</h3><p>Số liệu theo sản phẩm từ các phiếu đã ghi sổ.</p></div></div>
    <form className="catalog-filters" onSubmit={event => { event.preventDefault(); setSubmitted({ ...period }); }}>
      <label>Từ ngày<input type="date" required value={period.start} onChange={e => setPeriod({ ...period, start: e.target.value })} /></label>
      <label>Đến ngày<input type="date" min={period.start} required value={period.end} onChange={e => setPeriod({ ...period, end: e.target.value })} /></label>
      <button className="primary">Xem báo cáo</button>
    </form>
    {error && <p className="form-error" role="alert">{error}</p>}
    {!rows && !error && <p className="detail-info" role="status">Đang tính số liệu nhập–xuất–tồn…</p>}
    {rows && <div className="table-scroll"><table>
      <thead><tr><th>Sản phẩm</th><th>Đơn vị</th><th>Tồn đầu kỳ</th><th>Nhập trong kỳ</th><th>Xuất trong kỳ</th><th>Tồn cuối kỳ</th></tr></thead>
      <tbody>{rows.map(row => <tr key={row.id}>
        <td><strong>{row.name}</strong><small className="inline-small">{row.sku}</small></td>
        <td>{cleanText(row.unit)}</td>
        <td>{number.format(row.opening_quantity)}</td><td>{number.format(row.received_quantity)}</td>
        <td>{number.format(row.issued_quantity)}</td><td className="strong-number">{number.format(row.closing_quantity)}</td>
      </tr>)}</tbody>
    </table></div>}
  </section>;
}
