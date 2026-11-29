# LexStudy VN — Không Gian Ôn Luyện Thi Ngành Luật (Tích hợp Gemini AI & Đa Người Dùng)

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy)

Ứng dụng web ôn luyện thi chuyên biệt cho nhóm sinh viên ngành Luật (dưới 10–15 thành viên), giao diện **Hải Lam & Bạc Hà Thanh Mát**, khởi tạo sạch 100% không dữ liệu rác, tích hợp **Google Gemini AI** phân tích văn bản pháp lý và biên soạn **câu hỏi trắc nghiệm dài dạng tình huống**.

> **Chạy ngay trên chính GitHub (không cần cài thêm trang khác):** Sau khi up repo này lên GitHub, bấm nút xanh **`<> Code` → tab `Codespaces` → `Create codespace on main`**. GitHub sẽ tự cài đặt và bật server tại cổng `8000` (trong tab **PORTS** bên dưới, chuột phải dòng `8000` → **Port Visibility** → **Public** là có ngay link `https://...-8000.app.github.dev` cho mọi mạng 4G/Wi-Fi truy cập!).

---

## 1. Đẩy dự án lên GitHub an toàn

Tệp `.gitignore` đã cấu hình sẵn để **không làm lộ khóa API** hay cơ sở dữ liệu riêng tư. Tại thư mục `d:\Gia Linh`, mở PowerShell / Terminal và chạy:

```powershell
git init
git add .
git commit -m "Initialize LexStudy VN Law Study Platform with Gemini AI"
git branch -M main
git remote add origin https://github.com/<ten-tai-khoan>/<ten-repo>.git
git push -u origin main
```

---

## 2. Hai cách mở Server để các mạng khác (4G/5G/Wi-Fi khác) đều truy cập được

### Cách 1: Triển khai từ GitHub lên Cloud Server 24/7 (Railway.app hoặc Render.com — Khuyên dùng)
Dự án đã có sẵn `Dockerfile`, `railway.json` và `render.yaml`:
1. Đăng nhập **Railway.app** (hoặc **Render.com**) bằng tài khoản GitHub của bạn.
2. Chọn **New Project → Deploy from GitHub repo** và chọn repository bạn vừa đẩy lên.
3. Tạo một **Volume / Persistent Disk** gắn vào đường dẫn `/data` (để lưu bền vững SQLite DB và các tệp PDF/DOCX nhóm tải lên qua mỗi lần cập nhật code).
4. Trong mục **Variables (Biến môi trường)** trên Cloud, thêm:
   - `GEMINI_API_KEY` = `<Khóa lấy miễn phí tại https://aistudio.google.com/apikey>`
   - `LEXSTUDY_DATA_DIR` = `/data`
   - `LEXSTUDY_GROUP_PASSCODE` = `<Mật khẩu nhóm tùy chọn để người lạ trên mạng không tự ý tham gia>`
5. Hệ thống sẽ cấp sẵn một địa chỉ công khai `https://ten-nhom-cua-ban.up.railway.app` (hoặc `.onrender.com`) — các bạn ở bất kỳ mạng Wi-Fi hay 4G nào đều vào học và tải tài liệu chung được ngay!

### Cách 2: Chạy trực tiếp trên máy tính của bạn & phát ra Internet bằng Cloudflare Tunnel (Miễn phí)
Nếu bạn muốn đặt server ngay trên máy tính cá nhân mà bạn bè ở mạng khác vẫn vào được (không cần mở port modem):
1. Chạy server cục bộ:
   ```powershell
   python run.py
   ```
2. Mở một cửa sổ dòng lệnh thứ hai, chạy Cloudflare Quick Tunnel:
   ```powershell
   winget install --id Cloudflare.cloudflared
   cloudflared tunnel --url http://localhost:8000
   ```
3. Sao chép đường dẫn `https://xxxx.trycloudflare.com` hiện ra trên màn hình gửi cho nhóm học tập!

---

## 3. Tích hợp Gemini AI & Tạo câu hỏi trắc nghiệm dài

- Nhấn nút **`🤖 Cài đặt Gemini AI`** trên góc phải thanh trên cùng để nhập khóa API (nếu chưa đặt qua biến môi trường) và chọn mô hình (`gemini-3.8-flash`, `gemini-4-argon` hoặc `gemini-4-carbon`).
- Sau khi tải tệp `.pdf`, `.docx`, `.txt`, `.md` lên **Kho Tài liệu Chung**:
  - Bấm **`📖 Đọc & Phân tích AI` → `🤖 Phân tích bằng Gemini AI`** để AI tóm tắt học thuật, lọc quy phạm cốt lõi và chỉ ra các bẫy đề thi.
  - Bấm **`🤖 Tạo Trắc nghiệm dài`** (hoặc vào mục **Ôn tập & Thi thử** chọn *Câu hỏi Trắc nghiệm DÀI*) để Gemini xây dựng các câu hỏi tình huống pháp lý nhiều dữ kiện kèm 4 phương án lập luận chi tiết và trích dẫn nguyên văn điều khoản gốc.
