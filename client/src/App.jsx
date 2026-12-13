import { useEffect, useState } from "react";
import { api } from "./api.js";
import { cleanText } from "./text.js";
import { productGroups, storageTypes } from "./storage.js";
import { CatalogOptions, ProductEditor, SourceSummary, StorageSummary } from "./ProductClassification.jsx";
import DocumentDetail, { documentStatuses } from "./DocumentDetail.jsx";
import DocumentForm from "./DocumentForm.jsx";
import { StockCard, Counts } from "./StockOperations.jsx";
import StockReport from "./StockReport.jsx";

function Icon({ name, ...props }) {
  const paths = {
    dashboard: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
    products: "m12 3 9 5-9 5-9-5 9-5Z M3 8v9l9 5 9-5V8 M12 13v9 M7.5 5.5l9 5",
    batches: "M3 4h18v16H3z M3 10h18 M9 4v6 M15 10v10",
    receipts: "M12 3v12 m-5-5 5 5 5-5 M4 16v5h16v-5",
    issues: "M12 16V4 m-5 5 5-5 5 5 M4 16v5h16v-5",
    counts: "M9 3h6v4H9z M9 5H5v16h14V5h-4 M8 14l3 3 5-6",
    card: "M4 4h16v16H4z M4 9h16 M9 9v11 M4 14h16",
    reports: "M4 20h16 M6 16v-4 M12 16V5 M18 16V9",
    arrow: "M5 12h14 m-5-5 5 5-5 5",
    alert: "m12 3 10 18H2L12 3Z M12 9v5 M12 17h.01",
    logout: "M9 4H4v16h5 M10 12h11 m-4-4 4 4-4 4"
  };
  return <svg className="icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}><path d={paths[name] || paths.products} /></svg>;
}

function Brand({ login = false }) {
  return <div className={login ? "login-logo brand" : "brand"} aria-label="KhoSmart">
    <img className="brand-mark" src="/khosmart.svg" alt="" width="40" height="40" />
    <span className="brand-name">Kho<span>Smart</span></span>
  </div>;
}

const pageMeta = {
  dashboard: ["Tổng quan kho", "Tồn kho và chứng từ cần xử lý"],
  products: ["Sản phẩm", "Danh mục hàng hóa đang quản lý"],
  batches: ["Lô hàng", "Theo dõi vị trí, số lượng và hạn sử dụng"],
  receipts: ["Phiếu nhập", "Theo dõi yêu cầu nhập và phiếu nhập kho"],
  issues: ["Phiếu xuất", "Đề xuất lô xuất theo hạn dùng và ngày nhập"],
  card: ["Thẻ kho", "Theo dõi từng lần nhập, xuất và số dư theo sản phẩm"],
  counts: ["Kiểm kê", "Đối chiếu thực tế và sổ kho theo kế hoạch hoặc đơn hàng"],
  reports: ["Nhập – xuất – tồn", "Theo dõi biến động tồn kho theo kỳ"]
};

function formatNumber(value) { return new Intl.NumberFormat("vi-VN").format(Number(value || 0)); }
function formatDate(value) { return value ? new Intl.DateTimeFormat("vi-VN").format(new Date(value)) : "—"; }
const isOpenDocument = document => ["PENDING", "READY"].includes(document.status);
function statusText(status) { return documentStatuses[status] || status; }

export default function App() {
  const [session, setSession] = useState(() => JSON.parse(localStorage.getItem("warehouse_user") || "null"));
  const [page, setPage] = useState("dashboard");
  const [selectedDocument, setSelectedDocument] = useState(null);
  const [products, setProducts] = useState([]);
  const [batches, setBatches] = useState([]);
  const [receipts, setReceipts] = useState([]);
  const [issues, setIssues] = useState([]);
  const [dashboard, setDashboard] = useState(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const loadData = async () => {
    setError("");
    try {
      const [productData, batchData, receiptData, issueData, dashboardData] = await Promise.all([
        api("/catalog/products"), api("/catalog/batches"), api("/warehouse/receipts"), api("/warehouse/issues"), api("/warehouse/dashboard")
      ]);
      setProducts(productData); setBatches(batchData); setReceipts(receiptData); setIssues(issueData); setDashboard(dashboardData);
    } catch (err) { setError(err.message); }
  };
  useEffect(() => { if (session) loadData(); }, [session]);

  const notify = (message) => { setNotice(message); setError(""); window.setTimeout(() => setNotice(""), 3200); };
  const signOut = () => { localStorage.removeItem("warehouse_token"); localStorage.removeItem("warehouse_user"); setSelectedDocument(null); setSession(null); };
  const isManager = session?.role === "WAREHOUSE_MANAGER";
  const canCreate = isManager || session?.role === "WAREHOUSE_STAFF";
  if (!session) return <Login onLogin={setSession} />;

  const openDocument = (kind, id) => { setError(""); setSelectedDocument({ kind, id }); };
  const onDocumentDone = async message => {
    notify(message);
    await loadData();
    setSelectedDocument(null);
  };
  const myStatus = isManager ? "PENDING" : "READY";
  const pending = [...receipts.filter(isOpenDocument).map(x => ({ ...x, kind: "receipts", type: "Nhập" })), ...issues.filter(isOpenDocument).map(x => ({ ...x, kind: "issues", type: "Xuất" }))];

  const myCount = pending.filter(row => row.status === myStatus).length;
  return <div className="app-shell">
    <aside className="sidebar">
      <Brand />
      <div className="workspace-label">KHÔNG GIAN LÀM VIỆC</div>
      <nav aria-label="Điều hướng chính">{Object.keys(pageMeta).map(key => <button key={key} title={pageMeta[key][0]} aria-current={page === key ? "page" : undefined} className={page === key ? "nav-item active" : "nav-item"} onClick={() => { setPage(key); setSelectedDocument(null); }}><Icon name={key} /><span className="nav-label">{key === "dashboard" ? "Tổng quan" : pageMeta[key][0]}</span>{key === "dashboard" && myCount > 0 && <b>{myCount}</b>}</button>)}</nav>
      <div className="sidebar-foot"><div className="user-avatar">{session.name.slice(0, 1)}</div><div><strong>{session.name}</strong><small>{isManager ? "Quản lý kho" : "Nhân viên kho"}</small></div><button className="logout" title="Đăng xuất" aria-label="Đăng xuất" onClick={signOut}><Icon name="logout" /></button></div>
    </aside>
    <main className="main-content">
      <header><div><p className="eyebrow">KHOSMART / QUẢN LÝ KHO</p><h1>{pageMeta[page][0]}</h1><p className="subtitle">{pageMeta[page][1]}</p></div><div className="today">{new Intl.DateTimeFormat("vi-VN", { day: "2-digit", month: "long", year: "numeric" }).format(new Date())}</div></header>
      {notice && <div className="toast success">✓ {notice}</div>}{error && <div className="toast error">! {error}</div>}
      {page === "card" && <div hidden={Boolean(selectedDocument)}><StockCard products={products} onOpen={openDocument} /></div>}
      {selectedDocument ? <DocumentDetail key={`${selectedDocument.kind}-${selectedDocument.id}`} {...selectedDocument} isManager={isManager} onBack={() => setSelectedDocument(null)} onDone={onDocumentDone} /> : <>
      {page === "dashboard" && <Dashboard myStatus={myStatus} myCount={myCount} reload={loadData} data={dashboard} pending={pending} products={products} onOpen={openDocument} />}
      {page === "products" && <Products products={products} canEdit={isManager} reload={loadData} notify={notify} />}
      {page === "batches" && <Batches batches={batches} />}
      {page === "receipts" && <Documents canCreate={canCreate} type="receipt" documents={receipts} products={products} reload={loadData} notify={notify} setError={setError} onOpen={openDocument} />}
      {page === "issues" && <Documents canCreate={canCreate} type="issue" documents={issues} products={products} reload={loadData} notify={notify} setError={setError} onOpen={openDocument} />}
      {page === "counts" && <Counts products={products} isManager={isManager} notify={notify} />}
      {page === "reports" && <StockReport />}
      </>}
    </main>
  </div>;
}

function Login({ onLogin }) {
  const [email, setEmail] = useState("quanly@kho.local"); const [password, setPassword] = useState("123456"); const [error, setError] = useState(""); const [loading, setLoading] = useState(false);
  const submit = async e => { e.preventDefault(); setLoading(true); setError(""); try { const data = await api("/auth/login", { method: "POST", body: JSON.stringify({ email, password }) }); localStorage.setItem("warehouse_token", data.token); localStorage.setItem("warehouse_user", JSON.stringify(data.user)); onLogin(data.user); } catch (err) { setError(err.message); } finally { setLoading(false); } };
  return <div className="login-page"><div className="login-card"><Brand login /><p>Phần mềm quản lý kho hàng</p><h1>Chào mừng trở lại</h1><form onSubmit={submit}><label>Email<input type="email" value={email} onChange={e => setEmail(e.target.value)} required /></label><label>Mật khẩu<input type="password" value={password} onChange={e => setPassword(e.target.value)} required /></label>{error && <div className="form-error">{error}</div>}<button className="primary full" disabled={loading}>{loading ? "Đang đăng nhập..." : "Đăng nhập"}</button></form><small>Tài khoản mẫu đã được điền sẵn.</small></div></div>;
}

function Dashboard({ myStatus, myCount, reload, data, pending, products, onOpen }) {
  const low = products.filter(p => Number(p.current_stock) <= Number(p.minimum_stock));
  const [filter,setFilter] = useState("ALL");
  const queue = pending.filter(row => filter === "ALL" || row.status === filter)
    .sort((a,b) => Number(b.status === myStatus) - Number(a.status === myStatus)
      || new Date(b.created_at) - new Date(a.created_at));
  const cards = [
    ["Sản phẩm", data?.summary.product_count, "blue", "Trong danh mục", "products"],
    ["Lô còn hàng", data?.summary.batch_count, "orange", "Theo mã lô và sản phẩm", "batches"],
    ["Tồn thấp", low.length, "green", "Bằng hoặc dưới mức tối thiểu", "alert"],
    [myStatus === "PENDING" ? "Chờ bạn kiểm tra" : "Chờ bạn giao nhận", myCount, "purple", "Trong " + pending.length + " phiếu đang xử lý", "counts"]
  ];
  return <>
    <section className="stats">{cards.map(([name,value,color,note,icon]) => <article className="stat-card" key={name}>
      <div className={`stat-icon ${color}`}><Icon name={icon}/></div>
      <p>{name}</p><strong>{formatNumber(value)}</strong><small>{note}</small>
    </article>)}</section>
    <section className="panel table-panel ops">
      <div className="panel-head"><h3>Phiếu cần xử lý</h3>
        <div className="ops-controls"><button className="secondary" onClick={reload}>Tải lại</button>
        <select aria-label="Lọc phiếu" value={filter} onChange={e=>setFilter(e.target.value)}>
          <option value="ALL">Tất cả</option><option value="PENDING">Chờ kiểm tra</option><option value="READY">Chờ giao nhận</option>
        </select></div>
      </div>
      {!queue.length ? <Empty text="Không có phiếu phù hợp."/> :
        <div className="table-scroll queue"><table><thead><tr><th>Mã</th><th>Loại</th><th>Người lập</th><th>Ngày tạo</th><th>Trạng thái</th></tr></thead>
        <tbody>{queue.map(row => <tr key={row.kind+row.id}>
          <td><button className="document-link" onClick={()=>onOpen(row.kind,row.id)}>{row.code}</button></td>
          <td>{row.type}</td><td>{row.creator_name}</td><td>{formatDate(row.created_at)}</td>
          <td><span className={`status ${row.status.toLowerCase()}`}>{row.status==="PENDING" ? "Chờ kiểm tra" : row.kind==="receipts" ? "Chờ thực nhập" : "Chờ giao hàng"}</span></td>
        </tr>)}</tbody></table></div>}
    </section>
    {low.length>0 && <section className="panel table-panel ops"><div className="panel-head"><h3>Sản phẩm cần bổ sung</h3></div>
      <div className="table-scroll queue"><table><thead><tr><th>Sản phẩm</th><th>Đơn vị</th><th>Hiện có</th><th>Mức tối thiểu</th></tr></thead>
      <tbody>{low.map(p=><tr key={p.id}><td>{p.sku} · {p.name}</td><td>{cleanText(p.unit)}</td><td>{formatNumber(p.current_stock)}</td><td>{formatNumber(p.minimum_stock)}</td></tr>)}</tbody></table></div>
    </section>}
  </>;
}

function Products({ products, canEdit, reload, notify }) {
  const [editor, setEditor] = useState(null);
  const [group, setGroup] = useState("ALL");

  const visibleProducts = products.filter(p => group === "ALL" || (p.product_group || "UNASSIGNED") === group);

  async function saved(message) {
    setEditor(null);
    notify(message);
    await reload();
  }

  return (
    <section className="panel table-panel">
      <div className="panel-head">
        <div>
          <h3>Danh mục sản phẩm</h3>
          <p>{products.length} sản phẩm đang được theo dõi</p>
        </div>
        {canEdit && <button className="primary" disabled={Boolean(editor)} onClick={() => setEditor({})}>+ Thêm sản phẩm</button>}
      </div>

      {editor && <ProductEditor product={editor.product} onSaved={saved} onCancel={() => setEditor(null)} />}

      <div className="catalog-filters">
        <label>Lọc theo nhóm sản phẩm<select aria-label="Lọc theo nhóm sản phẩm" value={group} onChange={e => setGroup(e.target.value)}>
          <option value="ALL">Tất cả nhóm</option><CatalogOptions labels={productGroups} /><option value="UNASSIGNED">Chưa phân nhóm</option>
        </select></label>
      </div>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Mã SP</th>
              <th>Tên sản phẩm</th>
              <th>Nhóm sản phẩm</th>
              <th>Đơn vị tính</th>
              <th>Tồn hiện có</th>
              <th>Mức tối thiểu</th>
              <th>Trạng thái</th>
              {canEdit && <th>Thao tác</th>}
            </tr>
          </thead>
          <tbody>
            {!visibleProducts.length && <tr><td colSpan={canEdit ? 8 : 7} className="empty">Không có sản phẩm phù hợp.</td></tr>}
            {visibleProducts.map(p => {
              const isLow = Number(p.current_stock) <= Number(p.minimum_stock);
              return (
                <tr key={p.id}>
                  <td><code>{p.sku}</code></td>
                  <td><strong>{p.name}</strong>{p.description && <small className="inline-small">{p.description}</small>}{p.is_esd ? <small className="inline-small">ESD</small> : null}</td>
                  <td>{productGroups[p.product_group] || "Chưa phân nhóm"}</td>
                  <td>{cleanText(p.unit)}</td>
                  <td className="strong-number">{formatNumber(p.current_stock)}</td>
                  <td>{formatNumber(p.minimum_stock)}</td>
                  <td>
                    <span className={`status ${isLow ? "warning" : "approved"}`}>
                      {Number(p.current_stock) === 0 ? "Hết hàng" : isLow ? "Tồn kho thấp" : "Đủ hàng"}
                    </span>
                  </td>
                  {canEdit && <td><button className="secondary" aria-label={`Sửa phân loại ${p.sku}`} disabled={Boolean(editor)} onClick={() => setEditor({ product: p })}>Sửa phân loại</button></td>}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Batches({ batches }) {
  const [storage, setStorage] = useState("ALL");
  const visible = batches.filter(b => storage === "ALL" || b.storage_type === storage ||
    (storage === "PENDING" && b.storage_pending));
  return <section className="panel table-panel">
    <div className="panel-head">
      <div><h3>Lô hàng</h3><p>Theo thứ tự nhập kho</p></div>
      <span className="count-label">{visible.length} lượt nhập</span>
    </div>
    <div className="catalog-filters">
      <label>Lọc theo bảo quản<select value={storage} onChange={e => setStorage(e.target.value)}>
        <option value="ALL">Tất cả chế độ</option><CatalogOptions labels={storageTypes} />
        <option value="PENDING">Chờ xác minh</option>
      </select></label>
    </div>
    <div className="table-scroll"><table>
      <thead><tr><th>Mã lô</th><th>Lượt nhập</th><th>Sản phẩm</th><th>Nguồn hàng</th>
        <th>Yêu cầu bảo quản</th><th>Vị trí</th><th>Hạn sử dụng</th><th>Ngày nhập</th><th>Số lượng</th></tr></thead>
      <tbody>{visible.map(b => <tr key={b.id}>
        <td><code>{b.batch_code}</code></td>
        <td>#{b.id}{b.receipt_code && <small className="inline-small">{b.receipt_code}</small>}</td>
        <td><strong>{b.product_name}</strong><small className="inline-small">{b.sku}</small></td>
        <td><SourceSummary product={b} /></td><td><StorageSummary product={b} /></td>
        <td><span className="location">{b.location}</span></td>
        <td>{formatDate(b.expiry_date)}</td><td>{formatDate(b.received_at)}</td>
        <td className="strong-number">{formatNumber(b.quantity)} <span className="quantity-unit">{cleanText(b.unit)}</span></td>
      </tr>)}</tbody>
    </table>{!visible.length && <Empty text="Không có lô hàng phù hợp." />}</div>
  </section>;
}

function Documents({ canCreate, type, documents, products, reload, notify, setError, onOpen }) {
  const [showForm, setShowForm] = useState(false);
  const isReceipt = type === "receipt";
  const [status, setStatus] = useState("ALL");
  const filtered = documents.filter(d => status === "ALL" || d.status === status);
  return <section className="panel table-panel"><div className="panel-head"><div><h3>{isReceipt ? "Yêu cầu và phiếu nhập" : "Đề nghị và phiếu xuất"}</h3><p>{isReceipt ? "Tồn tăng khi thủ kho ghi nhận đã nhập" : "Tồn giảm khi thủ kho ghi nhận đã giao"}</p></div>
    <div className="ops-controls"><select value={status} aria-label="Lọc trạng thái" onChange={e=>setStatus(e.target.value)}>
      <option value="ALL">Mọi trạng thái</option>{Object.entries(documentStatuses).map(([k,v])=><option key={k} value={k}>{v}</option>)}
    </select>
    {canCreate && <button className="primary" disabled={showForm} onClick={() => setShowForm(true)}>+ {isReceipt ? "Yêu cầu nhập" : "Đề nghị xuất"}</button>}</div></div>{showForm && <DocumentForm isReceipt={isReceipt} products={products} onCancel={() => setShowForm(false)} onSaved={async result => {
    notify(result.message); setShowForm(false); setStatus("ALL");
    if (!isReceipt && result.id) onOpen("issues", result.id);
    try { await reload(); } catch (error) { setError(error.message); }
  }} />}<div className="table-scroll"><table><thead><tr><th>Mã yêu cầu / phiếu</th><th>{isReceipt ? "Đơn vị giao hàng / sản xuất" : "Bộ phận yêu cầu"}</th><th>Người lập</th><th>Ngày tạo</th><th>Dòng hàng</th><th>Trạng thái</th></tr></thead><tbody>{filtered.map(d => <tr key={d.id}><td><button className="document-link" onClick={() => onOpen(isReceipt ? "receipts" : "issues", d.id)}>{d.code}</button></td><td>{isReceipt ? d.supplier : d.requested_by}</td><td>{d.creator_name}</td><td>{formatDate(d.created_at)}</td><td>{d.item_lines}</td><td><span className={`status ${d.status.toLowerCase()}`}>{d.status === "READY" ? (isReceipt ? "Chờ thực nhập" : "Chờ giao hàng") : statusText(d.status)}</span></td></tr>)}</tbody></table>{!filtered.length && <Empty text="Không có phiếu phù hợp." />}</div></section>;
}

function Empty({ text }) { return <div className="empty"><span>□</span><p>{text}</p></div>; }

