# Hệ thống quản lý kho hàng

KhoSmart quản lý nhập, xuất và tồn kho theo quy trình QT.SX.01 của Công ty TNHH Handan. Dự án sử dụng React, Node.js/Express và MySQL.

## Cách nhóm chạy dự án

Nhóm dùng Docker Desktop để chạy MySQL trong container, vì vậy mỗi thành viên **không cần cài MySQL trực tiếp trên máy**. Docker cung cấp cùng phiên bản MySQL và tự khởi tạo database cùng dữ liệu mẫu. Backend và frontend hiện chạy bằng Node.js trên máy thành viên.

## Yêu cầu

- Git
- Docker Desktop đang chạy
- Node.js 20 trở lên
- pnpm 9 trở lên
- Visual Studio Code (khuyến nghị)

## Tải dự án lần đầu

Mở PowerShell hoặc terminal trong VS Code, chạy:

```powershell
git clone https://github.com/hieule1126/btl_ktpmud.git
cd btl_ktpmud
```

Nếu đã có bản sao dự án, cập nhật mã mới nhất:

```powershell
git pull origin main
```

Mở thư mục dự án trong VS Code nếu muốn chỉnh sửa:

```powershell
code .
```

## Khởi chạy dự án

Các lệnh dưới đây chạy từ thư mục gốc `btl_ktpmud`.

### 1. Khởi động database bằng Docker

Đảm bảo Docker Desktop đã mở, sau đó chạy:

```powershell
docker compose up -d
```

Lần đầu, Docker tải MySQL 8.4 và tạo database `warehouse_management` từ `database/schema.sql`. Lệnh khởi tạo chỉ chạy khi volume database được tạo lần đầu.

Kiểm tra MySQL đã chạy:

```powershell
docker compose ps
```

Nếu cổng `3306` đang được một dịch vụ MySQL khác sử dụng, hãy dừng dịch vụ đó rồi chạy lại lệnh trên.

### 2. Cấu hình và chạy backend

Tạo tệp cấu hình riêng trên máy của bạn. Trong PowerShell tại thư mục gốc, chạy:

```powershell
Copy-Item server/.env.example server/.env
```

Mở một terminal mới:

```powershell
cd server
pnpm install
pnpm dev
```

Backend cập nhật cấu trúc database trước khi mở API tại `http://localhost:3001`. Bước này chạy tự động với cả `pnpm dev` và `pnpm start`. Backend thử kết nối lại nếu MySQL đang khởi động.

### Cập nhật database đã có dữ liệu

Để nâng cấp database riêng mà chưa khởi động backend, chạy lệnh sau trong thư mục `server`.

```powershell
pnpm migrate
```

Migration có thể chạy lại. Phiếu đã ghi sổ giữ nguyên lịch sử và phân bổ. Phiếu đang xử lý giữ FIFO hoặc FEFO đã chọn. Phiếu cũ còn mở dùng phương pháp đã bỏ sẽ chuyển sang tự động. Khi nâng cấp, lịch sử cũ chỉ được khôi phục từ các mốc có thời gian và người xử lý xác định. Tồn từ phiên bản cũ giữ mốc nhập đang có, còn mỗi phiếu nhập ghi sổ sau nâng cấp tạo lượt nhập riêng. Lô cũ chưa có hồ sơ nhập riêng tiếp tục dùng thông tin bảo quản trước đây. Sau khi nâng cấp, khởi động lại backend và tải lại frontend.

### 3. Chạy frontend

Mở terminal thứ hai từ thư mục gốc:

```powershell
cd client
pnpm install
pnpm dev
```

Mở địa chỉ Vite hiển thị trong terminal, thường là `http://localhost:5173`.

### Tài khoản demo

- Quản lý kho: `quanly@kho.local` / `123456`
- Nhân viên kho: `nhanvien@kho.local` / `123456`

## Dừng và khởi động lại

Dừng các container sau khi dùng:

```powershell
docker compose down
```

Lệnh này giữ dữ liệu database. Để chạy lại, dùng `docker compose up -d`.

Nếu cần xóa database và tạo lại dữ liệu mẫu từ đầu, chạy:

```powershell
docker compose down -v
docker compose up -d
```

**Lưu ý:** `down -v` xóa toàn bộ dữ liệu đã lưu trong database Docker của máy bạn.

## Cách chỉnh sửa và gửi thay đổi lên GitHub

Mỗi thành viên có một nhánh riêng đã tạo sẵn. Hãy làm việc trên nhánh được ghi cạnh tên mình; không commit trực tiếp lên `main`.

| Thành viên | Nhánh |
|---|---|
| Phạm Minh Đức | `dev/pham-minh-duc` |
| Tô Thành Trung | `dev/to-thanh-trung` |
| Lưu Văn Thăng | `dev/luu-van-thang` |
| Nguyễn Tất Tuấn Kiệt | `dev/nguyen-tat-tuan-kiet` |
| Lê Đình Hiếu | `dev/le-dinh-hieu` |

### Lần đầu làm việc trên máy cá nhân

Sau khi clone dự án và vào thư mục `btl_ktpmud`, thành viên thay tên nhánh trong lệnh dưới đây bằng nhánh của mình:

```powershell
git fetch origin
git switch --track origin/dev/ten-nhanh-cua-ban
```

Ví dụ, Phạm Minh Đức chạy:

```powershell
git fetch origin
git switch --track origin/dev/pham-minh-duc
```

### Những lần làm việc tiếp theo

Trước khi sửa code, chuyển về nhánh của mình và lấy các thay đổi mới nhất của nhánh đó:

```powershell
git switch dev/ten-nhanh-cua-ban
git pull origin dev/ten-nhanh-cua-ban
```

Chỉnh sửa tệp bằng VS Code, sau đó kiểm tra thay đổi và lưu thành commit:

```powershell
git status
git add .
git commit -m "Mo ta ngan gon thay doi"
```

Đẩy commit lên đúng nhánh của mình:

```powershell
git push origin dev/ten-nhanh-cua-ban
```

Ví dụ, Phạm Minh Đức dùng:

```powershell
git push origin dev/pham-minh-duc
```

### Gửi thay đổi vào main

Trên GitHub, tạo **Pull Request** từ nhánh riêng của bạn vào `main`. Nhóm kiểm tra rồi mới merge Pull Request. Sau khi merge, cập nhật `main` trên máy:

```powershell
git switch main
git pull origin main
```

Khi bắt đầu phần việc mới, chuyển lại nhánh riêng và lấy các commit mới nhất của nhánh đó. Nếu GitHub báo xung đột hoặc cần cập nhật nhánh với `main`, hãy nhờ nhóm phối hợp xử lý trước khi merge Pull Request.

Mỗi thành viên cần được cấp quyền ghi (**Write**) vào repository để đẩy nhánh lên GitHub.

Không đưa `server/.env`, `node_modules` hoặc dữ liệu database cá nhân lên GitHub. Tệp `.env.example` là mẫu cấu hình dùng chung; mỗi người tạo `server/.env` riêng trên máy mình.

## Nghiệp vụ kho Handan

Database mẫu có 10 sản phẩm từ [danh mục Handan](https://handan.com.vn/), mỗi sản phẩm có một lô. Mã HD-001 đến HD-010, đơn vị tính, mức tồn, thông tin lưu kho và dữ liệu lô đều dùng để minh họa. Sản phẩm được lưu trữ (`archived = TRUE`) và các lô tương ứng không hiện trong danh mục, tổng quan tồn kho và báo cáo tồn, nhưng vẫn tra cứu được qua phiếu cũ.

- **Danh mục sản phẩm.** Mỗi SKU có tên, mô tả, nhóm, đặc tính ESD, đơn vị và mức tồn tối thiểu. Dùng mã riêng nếu hai mặt hàng không thể thay thế cho nhau khi xuất hàng.
- **Nguồn hàng.** Mỗi phiếu nhập chọn Handan tự sản xuất hoặc nhà cung cấp. Với hàng mua ngoài, nhập tên nhà cung cấp và đính kèm PDF thông tin sản phẩm hoặc giấy tờ pháp lý.
- **Bảo quản theo lô.** Trên từng dòng nhập, chọn kho khô hoặc nhập dải nhiệt độ, đánh dấu yêu cầu niêm phong và đính kèm PDF nếu bảo quản theo SDS. Mỗi tệp tối đa 5 MB, tổng tối đa 31 MB mỗi phiếu trên giao diện. Các dòng trùng SKU và mã lô trong cùng phiếu phải có cùng yêu cầu bảo quản. Xem hồ sơ tại chi tiết phiếu nhập và tab Lô hàng.
- **Nhập kho.** Ghi số yêu cầu hoặc chứng từ giao hàng, kê sản phẩm, số lượng, mã lô và yêu cầu bảo quản. Vị trí để trống khi lập phiếu. Sau khi kiểm tra hàng, sức chứa và điều kiện bảo quản, quản lý chỉ định vị trí cho từng dòng và ghi số biên bản. API review nhận locations gồm các cặp itemId và location. Nếu một dòng không đáp ứng, quản lý từ chối toàn phiếu kèm lý do mà không cần nhập vị trí. Thủ kho xác nhận nhập theo phiếu có đủ chữ ký. Phiếu bị từ chối lưu lý do.
- **Xuất kho.** Ghi số phiếu đề nghị đã duyệt BM.SX.01.02. Quản lý kiểm tra tồn và ghi số phiếu lĩnh BM.SX.01.06. Thủ kho giao theo phiếu xuất BM.SX.01.05 rồi ghi người ký nhận. Phần mềm chỉ cập nhật tồn sau khi ghi nhận thực nhập hoặc thực giao.
- **Xuất kho.** Mặc định AUTO chọn theo từng sản phẩm. Ưu tiên hạn gần nhất (FEFO), cùng hạn lấy lượt nhập sớm hơn. Lượt không ghi hạn xếp sau theo FIFO. Cùng ngày nhập thì lấy mã lượt nhỏ trước. Có thể chọn FIFO hoặc FEFO cho cả phiếu. Lô đã quá hạn hoặc hết hàng bị loại. Sau khi lập phiếu, mở chi tiết để xem đề xuất. Chỉ trừ tồn khi xác nhận giao, sau khi kiểm tra lại phân bổ. Không sửa tay số lượng từng lô.
- **Nhập kho.** Quản lý đối chiếu thủ công từng vị trí với yêu cầu bảo quản. Nếu không đáp ứng, chọn từ chối và ghi lý do. Khi bổ sung cùng mã lô, giữ nguyên vị trí và hạn dùng. Mỗi lần nhập tạo lượt riêng.
- **Lịch sử.** Mở chi tiết phiếu để xem các lần lập, kiểm tra, ghi sổ hoặc từ chối. Mỗi lần thay đổi trạng thái được lưu trong cùng giao dịch với phiếu. Backend tự nâng cấp khi khởi động, gồm bảng document_history và phương thức xuất trên từng dòng. Sao lưu dữ liệu trước khi nâng cấp. Không chạy lại schema.sql trên kho có dữ liệu.
- **Báo cáo nhập–xuất–tồn.** Chọn kỳ để xem tồn đầu kỳ, lượng nhập, lượng xuất và tồn cuối kỳ theo mã sản phẩm. Các phiếu đã ghi sổ được tính theo ngày nghiệp vụ.

## Kiểm tra

Trong thư mục `server`, chạy `pnpm test`. Với MySQL đang chạy, dùng `pnpm test:integration` để kiểm tra hai bước xử lý phiếu, phân bổ FIFO/FEFO, lịch sử, hồ sơ PDF, báo cáo và xử lý đồng thời. Trong `client`, chạy `pnpm build` để kiểm tra bản dựng.
