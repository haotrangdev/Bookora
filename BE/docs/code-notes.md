# Ghi chú nghiệp vụ trích từ comment cũ

Comment đã được gỡ khỏi code; các lý do/giả định quan trọng giữ ở đây, theo file. `grep -n <tên file>` để tra.

## BE/src/config.js

- địa chỉ công khai (ngrok...) chỉ để in link lúc khởi động
- khóa mã hóa số tài khoản hoàn tiền (production: bắt buộc DATA_ENC_KEY riêng)
- khóa cũ, chỉ dùng để giải mã khi xoay khóa
- yêu cầu/phút/IP cho /api/auth
- lần thử mã giảm giá/phút/IP
- báo giá + đặt hàng/phút/IP (mỗi lần báo giá gọi GHN)
- header ShopId của API tính phí / tạo / hủy vận đơn
- tùy chọn: GHN mặc định lấy theo cửa hàng
- 2 = giao hàng thương mại điện tử (tiêu chuẩn)
- token trong ?token= dễ lọt access log: production mặc định chỉ nhận qua header
- SMS_DRIVER=speedsms gửi OTP thật; để trống ở dev = in console. Production bắt buộc đặt driver (xem lib/sms.js).

## BE/src/db.js

- Chốt chặn cuối: chạy ở chế độ test mà DB không phải DB test thì dừng ngay (test ghi/xóa dữ liệu, tạm khóa ADMIN…)
- DECIMAL => number (tiền là số nguyên đồng)
- Mọi kết nối dùng UTC để NOW() khớp với Date của Node
- Chạy truy vấn; truyền conn để chạy trong transaction.
- Transaction: hoặc commit toàn bộ hoặc rollback toàn bộ. Gặp deadlock (ER_LOCK_DEADLOCK) thì chạy lại tối đa 3 lần.

## BE/src/lib/audit.js

- Ghi lịch sử thao tác (chỉ ghi thêm). Truyền conn để cùng transaction với thay đổi chính.

## BE/src/lib/ghn.js

- * Gọi GHN: luôn có timeout, lỗi mạng/timeout/HTTP/code != 200 đều quy về AppError (502/503/504), ghi IntegrationLog. `log: false` dùng cho lời gọi hàng loạt (đồng bộ danh mục) để không làm đầy bảng log; lỗi vẫn được ghi.

## BE/src/lib/mailer.js

- * Đưa email vào hàng đợi TRONG CÙNG transaction với dữ liệu nghiệp vụ => email chỉ được gửi sau khi dữ liệu đã lưu; dedupeKey chống gửi trùng.
- Worker: gửi email đang chờ; lỗi thì thử lại sau 1, 5, 15 phút (tham số), hết lượt => FAILED.
- "Giành" email bằng cách dời nextAttemptAt; chỉ 1 worker thắng

## BE/src/lib/params.js

- Tham số nghiệp vụ lưu ở SystemParameter; cache 30s để đỡ truy vấn lặp.

## BE/src/lib/sepay.js

- Thông tin chuyển khoản + QR SePay cho một khoản thu; `code` là mã đưa vào nội dung chuyển khoản.

## BE/src/lib/sms.js

- E.164 (+84912345678) -> số nội địa 0912345678 mà nhà cung cấp SMS Việt Nam nhận.
- * SpeedSMS: POST JSON, xác thực Basic (access token là username, mật khẩu để trống). CHƯA CHẠY THỬ VỚI TÀI KHOẢN THẬT: cần kiểm tra `sms_type` (2 = CSKH, 3 = brandname) và `sender` theo gói đã đăng ký.
- không ghi nội dung (có OTP)

## BE/src/middleware/auth.js

- * Xác thực: JWT chỉ mang sessionId; hiệu lực thật nằm ở bảng UserSession => khóa tài khoản / đổi mật khẩu / thu hồi phiên có hiệu lực NGAY.
- Kiểm tra vai trò ở từng thao tác (ADMIN có toàn bộ quyền của STAFF).
- Quyền theo từng thao tác: đọc từ DB mỗi request nên đổi quyền có hiệu lực ngay. ADMIN luôn đủ quyền.
- Nhân viên hoặc quản trị đã đăng nhập, chưa kiểm quyền cụ thể (mỗi route phải tự khai quyền).

## BE/src/modules/address/address.query.js

- Bản chụp địa chỉ giao hàng lưu cùng đơn (không đổi khi khách sửa sổ địa chỉ sau đó).

## BE/src/modules/address/address.service.js

- Khóa dòng khách hàng để các thao tác sổ địa chỉ của cùng một khách chạy lần lượt (đếm giới hạn, đổi mặc định).
- địa chỉ đầu tiên tự là mặc định
- Sửa địa chỉ. Khách đã chọn lại khu vực thì cờ needsConfirm được gỡ. isDefault chỉ có thể đặt true (đổi mặc định bằng cách chọn địa chỉ khác).
- Giữ nguyên khu vực cũ nhưng xác nhận lại (sau khi GHN đổi địa giới): chỉ thành công nếu bộ mã còn hợp lệ, tên được cập nhật theo danh mục.
- Xóa địa chỉ; nếu xóa địa chỉ mặc định thì chọn địa chỉ dùng gần nhất làm mặc định mới.
- Dùng khi đặt hàng: ghi nhận thời điểm dùng địa chỉ (phục vụ chọn mặc định mới).

## BE/src/modules/admin/revenue.query.js

- Doanh thu gộp theo kỳ, tách theo nguồn: bán online và bán tại quầy.
- Đơn online chỉ trừ phần tiền hàng đã hoàn (`returns.sql.js`), không trừ phí ship hoàn.

## BE/src/modules/admin/system.service.js

- Giới hạn [min, max] của từng tham số (GIẢ ĐỊNH của nhóm phát triển, cần chủ cửa hàng xác nhận); tham số chưa liệt kê: số nguyên dương.

## BE/src/modules/auth/auth.cleanup.js

- Xóa tài khoản chưa xác thực quá hạn, phiên và token hết hạn.

## BE/src/modules/auth/auth.facebook.js

- * Token phải do CHÍNH app này cấp (debug_token kiểm app_id) — nếu không, token Facebook của app khác có thể dùng để đăng nhập vào đây. Sau đó lấy id/tên/email từ /me và đối chiếu id với user_id của token.
- * Đăng nhập / đăng ký bằng Facebook (frontend lấy access token qua Facebook JS SDK, scope public_profile,email). Facebook KHÔNG bảo đảm email đã xác minh (khác Google) nên email từ Facebook không được tin: - Đã liên kết facebookId + tài khoản ACTIVE => đăng nhập. - Email chưa có tài khoản => tạo tài khoản UNVERIFIED (gắn facebookId) và gửi email xác thực; chỉ sau khi chủ email mở liên kết mới đăng nhập được   => kẻ dựng tài khoản Facebook mang email của người khác không vào được. - Email trùng tài khoản ĐANG HOẠT ĐỘNG chưa liên kết Facebook => không tự liên kết: 409 FACEBOOK_LINK_REQUIRED; chủ tài khoản đăng nhập   bằng mật khẩu/Google rồi liên kết qua POST /api/auth/facebook/link (linkFacebook). - Email trùng tài khoản mật khẩu CHƯA xác thực => 403 EMAIL_NOT_VERIFIED, không gắn facebookId, không đổi mật khẩu. Facebook không phải lúc nào cũng trả email (đăng ký bằng số điện thoại, hoặc từ chối quyền email) => từ chối, vì Account.email là bắt buộc.
- Ném SAU khi transaction đã commit để tài khoản UNVERIFIED và email xác thực được lưu
- * Liên kết Facebook vào tài khoản đang đăng nhập (đã chứng minh quyền sở hữu bằng mật khẩu/Google). Không cần trùng email. Một Facebook chỉ gắn với một tài khoản; tài khoản đã gắn Facebook khác thì không ghi đè.

## BE/src/modules/auth/auth.google.js

- * Đăng nhập / đăng ký bằng Google (frontend lấy ID token qua Google Identity Services). Email đã có: liên kết googleId; nếu tài khoản email chưa xác thực thì xóa mật khẩu cũ (người đăng ký trước không được giữ quyền vào).

## BE/src/modules/auth/auth.guest.js

- * Tìm hoặc tạo tài khoản GUEST theo SĐT (E.164). Account.email của GUEST là địa chỉ giả duy nhất theo SĐT (đồng thời chặn tạo trùng khi hai yêu cầu chạy song song); email thật khách nhập nằm ở Customer.contactEmail. Gọi lại với cùng SĐT cập nhật tên/email liên hệ mới nhất, giữ nguyên Customer. Trả { customerId, accountId, phone, created }.

## BE/src/modules/auth/auth.routes.js

- giỏ khách đã gộp vào tài khoản
- Client ID / App ID là giá trị công khai (không phải secret); frontend/trang demo dùng để dựng nút đăng nhập Google, Facebook
- Khách vãng lai: FE cần biết có phải xác nhận SĐT bằng OTP / Turnstile không (site key là giá trị công khai)

## BE/src/modules/auth/auth.service.js

- chống dò email qua thời gian phản hồi
- Yêu cầu link mới => link cũ mất hiệu lực. Chọn trước rồi thu hồi theo khóa chính (không khóa khoảng trống của index
- => không deadlock khi nhiều yêu cầu song song); tài khoản vừa tạo (fresh) chưa có token nào nên bỏ qua.
- Gửi lại email xác thực (dùng cho đăng nhập mạng xã hội): gửi quá dày thì bỏ qua thay vì ném lỗi, để không dồn email / không thu hồi link cũ liên tục. Trả true nếu đã gửi.
- không lộ email có tồn tại hay không
- lockedUntil được tính trước khi failedCount đổi (MySQL gán theo thứ tự trái → phải)
- Ghi nhận đăng nhập: cập nhật lastLoginAt, tạo phiên, gộp giỏ hàng khách vãng lai vào giỏ khách hàng.
- Tạo tài khoản + hồ sơ khách cho đăng nhập mạng xã hội; `idColumn` là googleId / facebookId.
- luôn trả 200 để không lộ email tồn tại
- mọi phiên đang có mất hiệu lực
- Dùng cho script khởi tạo: tạo quản trị viên đầu tiên (đã xác thực sẵn).

## BE/src/modules/cart/cart.cleanup.js

- Xóa giỏ khách vãng lai và giỏ thành viên quá hạn.
- Nhắc email thành viên có giỏ hàng bỏ quên: một lần cho mỗi trạng thái giỏ (sửa giỏ thì được nhắc lại).

## BE/src/modules/cart/cart.query.js

- Xem giỏ: báo từng dòng đổi giá / hết hàng / ngừng bán; dòng lỗi không làm hỏng dòng khác.

## BE/src/modules/cart/cart.routes.js

- Thành viên: giỏ theo customerId. Khách vãng lai: giỏ theo cookie phiên trình duyệt (giữ 30 ngày).

## BE/src/modules/cart/cart.service.js

- owner = { customerId } hoặc { sessionId }
- Thêm ấn bản: thêm lại cùng ấn bản thì cộng dồn; kiểm tra ≤ tối đa/dòng và ≤ khả dụng.
- Đổi số lượng; vượt giới hạn thì báo lỗi và giữ số lượng hợp lệ gần nhất.
- Mua lại: thêm các dòng sách của đơn cũ vào giỏ; dòng không còn bán / hết hàng được trả về trong `skipped`, số lượng bị cắt theo tồn.
- Đăng nhập: gộp giỏ khách vãng lai vào giỏ tài khoản (trùng thì cộng dồn, vẫn bị giới hạn/dòng).

## BE/src/modules/catalog/author.query.js

- Tìm tác giả / dịch giả (không phân biệt dấu, hoa thường) có sách đang bán. role: author | translator | bỏ trống = cả hai.

## BE/src/modules/catalog/catalog.delete.js

- Xóa cứng ấn bản CHƯA từng phát sinh giao dịch (đơn, kho, phiếu nhập...). Hết ấn bản thì xóa luôn tác phẩm. Đã dùng rồi thì 409.

## BE/src/modules/catalog/catalog.query.js

- Điều kiện tìm theo chữ: tên sách, nhà xuất bản, tác giả và (nếu từ khóa giống mã) ISBN.
- Collation utf8mb4_0900_ai_ci bỏ qua hoa/thường và dấu, nhưng có thể coi đ/Đ là chữ riêng (không khớp d) => không dựa vào collation:
- tên sách + tác giả tìm trên Work.searchText (đã bỏ dấu, đ -> d, chữ thường) với từ khóa cũng được chuẩn hóa như vậy;
- title LIKE giữ lại cho dòng cũ chưa có searchText; nhà xuất bản / tác giả đệm thêm REPLACE đ -> d.
- mặc định chỉ ON_SALE: Ẩn / Ngừng kinh doanh không xuất hiện ở danh sách công khai; admin truyền `status` ('ALL' = mọi trạng thái)
- Mỗi tác phẩm hiển thị 1 dòng, đại diện bởi ấn bản có giá thấp nhất.
- Không có kết quả => gợi ý sách bán chạy
- Mỗi nhóm đếm số tác phẩm theo các bộ lọc ĐANG CHỌN, trừ chính nhóm đó (để còn thấy lựa chọn khác). Tên sách -> tác giả/dịch giả/NXB... thu hẹp dần.
- Ấn bản Ẩn không truy cập được; Ngừng kinh doanh vẫn xem được (kèm nhãn, không có nút mua)
- Thứ hạng bán chạy trong tháng: lấy thể loại mà sách xếp cao nhất (Top 100)
- Số cuốn tối đa thêm được vào giỏ cho ấn bản này

## BE/src/modules/catalog/catalog.service.js

- Sửa giá / trạng thái kinh doanh, ghi lịch sử (giá trước và sau, lý do). Đơn đã tạo giữ nguyên đơn giá.
- Giá KM đang do chiến dịch quản lý: admin nhập giá tay => thành giá nhập tay (job không gỡ nữa);
- chỉ đổi giá niêm yết => bỏ giá KM cũ, job khuyến mãi tính lại theo giá niêm yết mới (trong vòng 1 phút).
- Cảnh báo (không chặn) khi giá bán thấp hơn giá vốn bình quân

## BE/src/modules/catalog/options.query.js

- So sánh các ấn bản của cùng tác phẩm: NXB, năm in, số trang, giá.

## BE/src/modules/catalog/recommend.query.js

- Sách khách đã mua/lưu (điểm 3/1) — nền cho hồ sơ sở thích và để loại khỏi gợi ý.
- * Gợi ý sách: chấm điểm sách chưa mua theo thể loại (×1) và tác giả (×2) trùng với lịch sử của khách, thiếu thì bù bằng sách bán chạy 90 ngày. Khách vãng lai chỉ nhận sách bán chạy.

## BE/src/modules/catalog/translator.js

- Thay toàn bộ dịch giả của ấn bản bằng danh sách tên (giữ thứ tự nhập, bỏ trùng); người chưa có thì tạo ở bảng Author.
- Map editionId => [{ authorId, name }] theo thứ tự dịch giả.

## BE/src/modules/discount/discount.routes.js

- trần giảm (dùng cho PERCENT)
- Mã (code) không đổi sau khi tạo
- Quản trị mã giảm giá: chỉ ADMIN (giả định)
- Khách hàng: xem trước mức giảm theo giỏ hàng (giới hạn tần suất để chống dò mã)

## BE/src/modules/discount/discount.service.js

- * Các dòng hàng đủ điều kiện của mã: loại sách đang khuyến mãi (excludeOnSale) và giới hạn theo thể loại (thể loại được chọn + thể loại con trực tiếp). `lines` = [{ editionId, quantity, unitPrice, listPrice }].
- Số tiền giảm (đồng, làm tròn xuống): PERCENT có trần maxDiscount; FIXED; không vượt tiền hàng đủ điều kiện.
- * Kiểm tra và tính giảm giá cho một mã. Ném 422 với `code` lỗi rõ ràng. `code` là dòng DiscountCode (đã khóa FOR UPDATE nếu đang trong luồng đặt hàng).
- Xem trước mức giảm theo giỏ hàng hiện tại (chưa trừ lượt).
- Đánh giá mã trên một tập dòng hàng cho trước (báo giá checkout) — không khóa, không trừ lượt.
- * DÙNG TRONG TRANSACTION ĐẶT HÀNG (trước khi INSERT Orders): khóa dòng mã, kiểm tra lại toàn bộ điều kiện rồi tăng usedCount trong cùng transaction => nhiều khách đặt cùng lúc không vượt tổng lượt / lượt mỗi khách. Trả { discountCodeId, amount }. Sau khi INSERT Orders phải gọi `recordDiscountUsage`.
- Ghi lượt dùng gắn với đơn (mỗi đơn tối đa một mã). Gọi sau khi đã INSERT Orders, cùng transaction.
- * Trả lượt mã ĐÚNG MỘT LẦN khi đơn hủy / hết hạn thanh toán / hoàn về / trả hàng. Chống trùng bằng cờ Orders.discountReturnedAt (UPDATE có điều kiện => chỉ một lời gọi thắng). Trả true nếu lần gọi này đã trả lượt.
- Mã chưa từng có đơn dùng => xóa hẳn; ngược lại chuyển "Ngừng áp dụng" (INACTIVE) để giữ lịch sử đơn.
- Job: mã quá hạn => "Hết hiệu lực".

## BE/src/modules/exception/exception.service.js

- Ngoại lệ quá `autoCloseAt` mà chưa ai xử lý thì tự đóng (giữ nguyên dữ liệu, chỉ đánh dấu).

## BE/src/modules/geo/geo.routes.js

- công khai: form địa chỉ cần chọn tỉnh/quận/phường trước khi đăng nhập
- Đồng bộ chạy nền (hàng trăm lời gọi GHN): trả 202 ngay, xem kết quả ở GET /status

## BE/src/modules/geo/geo.service.js

- * Kiểm tra bộ ba (tỉnh, quận, phường) nằm trong danh mục GHN đang hoạt động và khớp phân cấp. Trả về tên chuẩn từ danh mục (không tin tên do client gửi).
- * Đồng bộ danh mục từ GHN. Lấy đủ dữ liệu trước rồi mới ghi trong MỘT transaction: lỗi giữa chừng không làm mất danh mục cũ; mục GHN không còn trả về chỉ bị đánh dấu inactive. Địa chỉ khách có phường/quận bị đổi tên hoặc biến mất được gắn needsConfirm để khách xác nhận lại.

## BE/src/modules/inventory/costing.js

- Hàm thuần (không đụng DB) cho giá vốn và mức tồn tối thiểu => dễ kiểm thử.
- * Giá vốn bình quân gia quyền sau khi nhập `qty` cuốn giá `unitCost`. Chưa có tồn hoặc chưa có giá vốn (0) => lấy luôn giá nhập, tránh kéo giá vốn về 0.
- * Giá vốn sau khi điều chỉnh giá nhập của một dòng phiếu cũ. Chênh lệch chỉ ảnh hưởng phần của lô đó còn nằm trong kho (tối đa `lotQty`, tối đa `onHand`); phần đã bán giữ nguyên (không tính lại báo cáo kỳ cũ). Hết tồn => giá vốn giữ nguyên.
- * Tồn tối thiểu = doanh số bình quân/ngày x thời gian giao + tồn an toàn. Kẹp trong [floor, cap] (cap = 0 => không trần). Số lượng đặt lại = lớn nhất của (tồn tối thiểu, nhu cầu `horizonDays` ngày), tối thiểu 1. (Công thức là giả định vì SRS chưa nêu chi tiết; các tham số lấy từ SystemParameter.)
- sàn/trần cấu hình (cap = 0 là không giới hạn); sàn thắng trần nếu cấu hình ngược
- * Dự báo nhập hàng một ấn bản. Vị thế = khả dụng + đang đặt NCC chưa nhận. Mục tiêu = nhu cầu trong (thời gian giao + `horizonDays`) + tồn an toàn; gợi ý = mục tiêu - vị thế (không âm). Mức khẩn: CRITICAL = tồn khả dụng hiện tại không đủ bán hết thời gian giao; SOON = vị thế đã dưới điểm đặt lại; OK = còn lại.

## BE/src/modules/inventory/inventory.jobs.js

- * Tính lại tồn tối thiểu, số lượng đặt lại, nhà cung cấp mặc định từ doanh số (nhật ký SALE) và thời gian giao. Cột nào đã bị ghi đè (…Overridden) thì giữ nguyên - điều kiện nằm ngay trong câu UPDATE nên không ghi đè nhầm khi chạy song song.
- Nội dung email đặt hàng gửi NCC (văn bản thuần: mã phiếu, bảng ISBN - tên sách - số lượng).
- Đưa email đặt hàng vào outbox cùng transaction với phiếu; NCC không có email thì bỏ qua. dedupeKey theo phiếu => không gửi trùng.
- Tự tạo phiếu đặt hàng (gộp theo nhà cung cấp mặc định) cho ấn bản có khả dụng < tồn tối thiểu và chưa có phiếu đang chờ nhận.
- khóa dòng tồn kho rồi kiểm tra lại trong transaction
- Tự đóng phiếu đặt hàng quá PO_AUTO_CLOSE_DAYS ngày chưa nhận đủ.
- Tự hủy phiếu nhập nháp quá IMPORT_DRAFT_AUTO_CANCEL_DAYS ngày chưa xác nhận.
- Email tóm tắt mỗi ngày các ấn bản dưới mức tồn tối thiểu (dedupeKey theo ngày + người nhận => không gửi trùng).

## BE/src/modules/inventory/inventory.query.js

- * Gợi ý số lượng nên đặt NCC: tốc độ bán `SALES_AVG_DAYS` ngày gần nhất, thời gian giao của NCC mặc định, trừ phần đã đặt chưa nhận. Chỉ trả ấn bản có gợi ý > 0, khẩn nhất trước; `bySupplier` gộp sẵn để lập phiếu đặt.

## BE/src/modules/inventory/inventory.routes.js

- Giá nhập: `unitCost` > `discountPercent` (% chiết khấu trên giá bìa) > giá/chiết khấu đã lưu của NCC (SupplierEdition, Supplier.defaultDiscountPct).
- Điều chỉnh giá nhập: quyền riêng (mặc định chỉ ADMIN và kế toán)

## BE/src/modules/inventory/inventory.service.js

- Ghi đè tồn tối thiểu / số lượng đặt lại / nhà cung cấp mặc định (giá trị ghi đè không bị tính lại).
- * Kiểm kê / điều chỉnh tồn kho (client quét mã vạch rồi gửi ISBN + số đếm thực tế). Mỗi dòng đặt lại tồn thực tế; chênh lệch ghi vào nhật ký biến động và trả về như phiếu chênh lệch. type: ADJUST (kiểm kê) hoặc DAMAGE (hư hỏng, chỉ giảm). Ấn bản "Ngừng kinh doanh" vẫn được điều chỉnh. `countedAt` (tùy chọn, mặc định = lúc chốt): thời điểm nhân viên đếm. Hàng nhập/bán giữa `countedAt` và lúc chốt không bị ghi đè: chênh lệch = số đếm - tồn hệ thống tại `countedAt`, tồn mới = tồn hiện tại + chênh lệch. (RETURN_TO_WAREHOUSE không đổi tồn thực nên không tính.) Nếu tồn mới < số đã giữ cho đơn hàng thì chặn cả đợt (việc tự hủy đơn đặt muộn nhất + hoàn tiền làm cùng module đặt hàng).
- không dòng nào bị loại nên thứ tự khớp
- tồn hệ thống tại thời điểm đếm
- * Kiểm hàng "chờ kiểm" (hoàn về / trả hàng): cuốn nguyên vẹn cộng vào tồn thực tế, cuốn hư hỏng bị loại khỏi hàng chờ kiểm. (Việc đưa hàng vào "chờ kiểm" sẽ do module đơn hàng/trả hàng thực hiện.)

## BE/src/modules/inventory/lines.js

- Giá nhập từ % chiết khấu trên giá bìa, làm tròn đồng; NaN nếu thiếu dữ liệu để dòng bị báo lỗi giá nhập.
- * Chuẩn hóa dòng hàng (theo editionId hoặc isbn). Không ném lỗi: trả { resolved, errors } để dùng cho cả "xem trước" (báo lỗi từng dòng) lẫn tạo phiếu thật. Chặn ấn bản "Ngừng kinh doanh" (vẫn cho điều chỉnh tồn kho ở chỗ khác) và dòng trùng.

## BE/src/modules/inventory/location.query.js

- Hàng theo vị trí (mỗi dòng = một ấn bản tại một vị trí); lọc theo mã sản phẩm (ISBN), tên sách, vị trí, kho, khu.
- Vị trí của một ấn bản + phần chưa xếp vị trí.

## BE/src/modules/inventory/location.service.js

- locationId hoặc mã vị trí -> vị trí đang hoạt động (null nếu không truyền).
- Phần tồn chưa xếp vị trí = tồn thực tế - tổng đã xếp. Khóa dòng Inventory.
- Xếp hàng vừa tăng tồn (nhập kho, kiểm kê thừa) vào vị trí. Gọi SAU khi đã cộng Inventory.
- Lấy hàng từ vị trí đã chọn cho phiếu xuất. Gọi TRƯỚC khi trừ Inventory (không chọn vị trí thì trigger DB tự trừ).
- Xếp hàng từ phần chưa có vị trí vào kệ (from = null), chuyển giữa 2 vị trí, hoặc bỏ xếp (to = null).

## BE/src/modules/inventory/lot.query.js

- status: OPEN (còn hàng) | DEPLETED (hết)
- Lô của một ấn bản (thứ tự sẽ được xuất: nhập trước, xuất trước) + phần tồn chưa gắn lô (hàng có từ trước khi theo dõi lô, kiểm kê thừa, hàng trả về...).

## BE/src/modules/inventory/purchaseOrder.query.js

- Quét ISBN đầu tiên khi lập phiếu nhập: tìm các phiếu đặt hàng đang chờ nhận có chứa ấn bản này.

## BE/src/modules/inventory/voucher.service.js

- Xem trước (nhập Excel/nhập tay): trả dòng hợp lệ và lỗi từng dòng, không ghi dữ liệu.
- Nhập thẳng: tạo phiếu và xác nhận trong cùng một transaction (không cần bước duyệt riêng).
- Sửa phiếu nháp: thay toàn bộ dòng hàng (phiếu đã xác nhận không sửa được).
- * Xác nhận nhập kho: đối chiếu số thực nhận (có thể kèm ISBN đã quét), tăng tồn thực tế, tính lại giá vốn bình quân gia quyền, ghi nhật ký biến động, cập nhật phiếu đặt hàng. Tất cả trong một transaction. `lines` (tùy chọn) phải phủ đủ mọi dòng của phiếu; không gửi => nhận đúng như phiếu.
- Số thực nhận từng dòng + đối chiếu ISBN quét
- Ghi số thực nhận vào phiếu (dòng nhận 0 cuốn thì bỏ) - vẫn còn DRAFT nên trigger cho phép
- đã sắp theo editionId => khóa theo thứ tự cố định, tránh deadlock
- Chênh lệch với đơn đặt NCC: còn thiếu (outstanding) hoặc nhận vượt (over); cảnh báo nhận vượt cho người xác nhận
- * Phiếu điều chỉnh giá nhập (chỉ ADMIN gọi ở route). Phiếu gốc không bị sửa; giá vốn được tính lại theo chênh lệch. Công nợ phiếu (`totalAmount`) và giá lô (`StockLot.unitCost`) cũng đổi theo chênh lệch trên phần chưa trả NCC; không được thấp hơn `paidAmount`. OrderItem.costPrice đã chốt khi xuất kho nên báo cáo kỳ cũ không bị tính lại.

## BE/src/modules/order/allocate.js

- * Chia giảm giá theo dòng: mã giảm giá chỉ chia cho các dòng đủ điều kiện (`eligibleEditionIds`; null = mọi dòng), phần còn lại (combo, điểm) chia theo tiền hàng còn lại của từng dòng sau khi trừ phần mã. `lines` = [{ editionId, lineTotal }]. Trả mảng cùng thứ tự `lines`; tổng đúng bằng codeAmount + otherAmount.

## BE/src/modules/order/guest.routes.js

- Khách vãng lai đặt sách giấy (không đăng nhập): giỏ theo cookie `cart_sid`; tra cứu/hủy/xem thanh toán bằng token hoặc OTP.

## BE/src/modules/order/order.query.js

- Chi tiết đơn. Truyền customerId để chỉ cho xem đơn của chính mình (đơn của người khác => 404).
- JSON_UNQUOTE trả về utf8mb4_bin: ép lại để tìm không phân biệt hoa thường/dấu
- Nhân viên: tìm theo mã đơn, SĐT / tên người nhận, tên khách, mã vận đơn; lọc theo trạng thái.
- Dữ liệu in lại phiếu đóng gói (frontend tự dàn trang in). Tiền thu hộ = tổng đơn nếu COD, 0 nếu đã/đang thanh toán trực tuyến.

## BE/src/modules/order/order.routes.js

- tổng khách đã thấy ở bước báo giá
- Header `Idempotency-Key` (8–64 ký tự) bắt buộc: gửi lại cùng khóa trả về đúng đơn đã tạo (200), không tạo đơn thứ hai.

## BE/src/modules/order/order.service.js

- Vận đơn đã rời kho / đã có kết quả giao => không còn hủy đơn được
- * Trả hàng đã giữ cho đơn ĐÚNG MỘT LẦN (cờ Orders.stockRestoredAt, UPDATE có điều kiện => chỉ một lời gọi thắng). Chỉ dùng khi hàng chưa giao cho GHN (hủy / hết hạn thanh toán): sau khi GHN lấy hàng, phần giữ đã được chuyển thành xuất kho (mục 8) nên không được gọi hàm này nữa. Trả true nếu lần gọi này đã trả hàng.
- khóa theo thứ tự cố định => không deadlock
- Khóa tồn kho các ấn bản trong đơn (theo thứ tự id để tránh deadlock). Đơn ebook không có kho.
- Giỏ / giá có thể đã đổi từ lúc báo giá.
- Ghi đơn; trùng mã đơn ngẫu nhiên thì thử mã khác (tối đa 5 lần).
- trùng mã đơn ngẫu nhiên: thử mã khác
- * Tạo đơn MỘT LẦN DUY NHẤT cho mỗi (khách, idempotencyKey): gửi lại do lỗi mạng trả về đúng đơn đã tạo. Mọi số tiền được tính lại ở server; `expectedTotal` là tổng khách đã thấy — khác thì 409 QUOTE_CHANGED kèm báo giá mới. Trong MỘT transaction: khóa khách -> khóa tồn kho (theo thứ tự id) -> đối chiếu giá/giỏ -> trừ lượt mã -> ghi đơn -> giữ hàng -> xóa dòng đã đặt khỏi giỏ -> xếp email xác nhận. Lỗi ở bất kỳ bước nào là hoàn tác toàn bộ. COD: đơn xác nhận ngay (CONFIRMED). SePay: chờ thanh toán PENDING_PAYMENT, hết hạn sau PAYMENT_TIMEOUT_MINUTES. `ctx` dành cho khách vãng lai: { owner (giỏ cookie), address (nhập tay), guest, lookupUrl: (orderId) => link tra cứu }.
- gồm gọi GHN: làm TRƯỚC transaction để không giữ khóa trong lúc chờ mạng
- các đơn của cùng một khách chạy lần lượt
- ids đã sắp xếp; quote.items theo thứ tự giỏ nên khóa đã giữ ở trên
- dynamic: tránh vòng import order <-> payment
- * Phần hủy trong transaction (đã khóa dòng Orders): đổi trạng thái, trả hàng giữ và lượt mã đúng một lần. Đơn đã thanh toán => paymentStatus REFUND_PENDING + tạo bản ghi Refund.
- * Hủy đơn. actor = { customerId } (khách: chỉ khi GHN chưa lấy hàng) hoặc { accountId, staff: true } (nhân viên/admin, bắt buộc có lý do — hàng thiếu/hỏng...). Có vận đơn GHN chưa lấy hàng thì hủy vận đơn trước; GHN lỗi => không hủy đơn.
- GHN lỗi => ném AppError, đơn giữ nguyên
- Đọc lại vận đơn khi đã khóa đơn: ensureShipment có thể vừa tạo/gắn vận đơn sau lần đọc ở trên
- lần sau sẽ hủy vận đơn trước
- Sửa người nhận / SĐT / địa chỉ chi tiết (không đổi tỉnh–quận–phường vì phí ship đã tính) khi đơn chưa đóng gói. Đã có vận đơn GHN thì cập nhật GHN trước.
- * Job (mỗi phút): đơn thanh toán trực tuyến quá hạn (+ SEPAY_GRACE_MINUTES ân hạn cho chuyển khoản) => EXPIRED, trả hàng đã giữ và lượt mã. Mỗi đơn một transaction riêng, kiểm tra lại điều kiện sau khi khóa dòng nên chạy đồng thời với thanh toán / hủy tay vẫn đúng.
- đã thanh toán / hủy trong lúc chờ

## BE/src/modules/order/quote.service.js

- Kích thước mặc định (mm) cho ấn bản chưa khai báo; GHN yêu cầu cm nguyên >= 1.
- * Kiện hàng gửi GHN: khối lượng = tổng khối lượng sách + bao bì; dài/rộng = lớn nhất, cao = tổng chiều dày (xếp chồng). Hàm thuần để dễ kiểm thử. `lines` = [{ quantity, weightGram, lengthMm, widthMm, heightMm }].
- * Hỏi GHN phí vận chuyển. Không đặt được hàng nếu GHN lỗi hoặc không giao được tới địa chỉ (mọi lỗi của GHN được ném ra nguyên vẹn dạng AppError 502/503/504). GIẢ ĐỊNH CHƯA KIỂM CHỨNG VỚI GHN THẬT: endpoint `/v2/shipping-order/fee`, header ShopId, trường `data.total`.
- * Tắt COD khi khách có >= COD_DISABLE_RETURNED_COUNT đơn COD hoàn về kho trong COD_DISABLE_WINDOW_DAYS ngày. "Hoàn về do không nhận hàng" = đơn COD ở trạng thái RETURNED_TO_WAREHOUSE và không có yêu cầu đổi trả (ReturnRequest = trả sau khi nhận). Orders chưa có cột thời điểm hoàn nên tạm tính theo createdAt.
- Phí ship thật sự khách phải trả: miễn phí khi tiền hàng sau giảm >= ngưỡng.
- Ngưỡng freeship áp dụng: ngưỡng nội thành (HCM, Hà Nội) khi đã đặt > 0, nếu không thì ngưỡng chung.
- Đọc kích thước/khối lượng các ấn bản để tính kiện hàng.
- còn nằm trong vùng GHN giao hàng; lấy tên theo danh mục
- * Báo giá checkout cho giỏ hàng + địa chỉ hiện tại. Mọi số tiền đều tính ở server. Ném 409 CART_NOT_PURCHASABLE nếu giỏ còn dòng hết hàng / ngừng bán (khách phải sửa giỏ trước). Kết quả dùng lại ở bước tạo đơn: `lines` (chốt giá từng dòng), `ghnFee` (phí GHN gốc, chưa miễn phí). Mặc định giỏ theo customerId và địa chỉ lấy từ sổ địa chỉ; khách vãng lai truyền `owner` (giỏ cookie), `address` (địa chỉ nhập tay) và `guest: true`.
- eligibleEditionIds chỉ dùng nội bộ, không lộ ra API

## BE/src/modules/payment/payment.service.js

- * SePay gửi `Authorization: Apikey <key>` (cách README/Swagger mô tả). Chữ ký HMAC chỉ dùng khi request THỰC SỰ mang header chữ ký: đặt SEPAY_WEBHOOK_SECRET không còn làm mọi webhook dùng API key bị 401. Request không mang thông tin xác thực nào hợp lệ => 401.
- * Tiền về sau hạn: nếu còn trong ORDER_LATE_PAY_HOURS, đủ tiền, đơn không dùng mã giảm giá/mã freeship/điểm (đã trả lại, không đòi lại được) và còn đủ hàng thì khôi phục đơn (EXPIRED -> chờ thanh toán, giữ hàng lại) để luồng thanh toán bình thường xác nhận; ngược lại trả false => hoàn tiền như cũ.

## BE/src/modules/pos/pos.query.js

- Hàng đang về: đặt NCC chưa nhận hết + phiếu nhập nháp + chờ kiểm. Chỉ để báo nhân viên, không cho bán trước.
- Tra sách theo ISBN (quét mã vạch): giá, tồn khả dụng, hàng đang về.

## BE/src/modules/pos/pos.service.js

- khóa theo thứ tự cố định => không deadlock
- trừ phần đã giữ cho đơn online
- Hủy hóa đơn (nhập sai / khách trả lại ngay): cộng tồn trở lại đúng một lần.
- Tiền hoàn cho `qty` cuốn của một dòng: đơn giá × số lượng trừ phần giảm giá combo phân bổ theo giá trị dòng.
- * Khách trả lại một phần hóa đơn quầy: cộng tồn đúng số cuốn trả, hoàn tiền theo phương thức thanh toán của hóa đơn gốc (ghi vào ca đang mở của người thực hiện, kể cả khi hóa đơn thuộc ca đã chốt, trong hạn `POS_REFUND_DAYS`), thu hồi điểm theo tỷ lệ. Trả nốt cuốn cuối cùng thì hoàn đúng phần còn lại để tổng hoàn = tổng thu.
- trả nốt: không lệch vài đồng do làm tròn

## BE/src/modules/promotion/promotion.routes.js

- EDITION/CATEGORY/PUBLISHER: danh sách id; ISBN_LIST: danh sách ISBN-13 (chỉ số)
- Kiểm tra phần phụ thuộc giữa các trường (dùng chung cho tạo mới và sửa từng phần).
- Quản lý khuyến mãi: chỉ quản trị viên (giả định; SRS chưa tách quyền với nhân viên)

## BE/src/modules/promotion/promotion.service.js

- số ấn bản vi phạm tối đa trả về trong thông báo lỗi
- Giá sau khuyến mãi (đồng, số nguyên). PERCENT làm tròn tới đồng gần nhất.
- Cùng công thức, viết bằng SQL để kiểm tra hàng loạt.
- * Điều kiện chọn ấn bản theo phạm vi. `tgt` = { sql, params }: tập targetId (danh sách trực tiếp hoặc truy vấn PromotionTarget). Thể loại: tính thể loại được chọn và các thể loại con trực tiếp (cùng quy tắc với bộ lọc sách).
- Tên đối tượng cho thông báo/chi tiết.
- Chuyển danh sách đầu vào (ISBN hoặc id) thành id đối tượng, báo lỗi nếu có mục không tồn tại.
- * Kiểm tra giá khuyến mãi trên toàn bộ ấn bản thuộc phạm vi:  - giá sau KM phải >= 1 đồng  - giá thấp hơn giá vốn bình quân => chặn, trừ khi admin xác nhận bán lỗ kèm lý do.
- Chiến dịch đã hết hạn: chỉ sửa được khi gia hạn (endAt ở tương lai) => chạy lại
- Kiểm tra lại giá khi đổi mức giảm / phạm vi / bỏ xác nhận bán lỗ
- Chiến dịch chưa bắt đầu => xóa hẳn. Đã bắt đầu => chỉ dừng (INACTIVE) để giữ lịch sử.
- Khóa toàn cục (theo tên) trên một kết nối riêng: nhiều instance cùng chạy job không giẫm lên nhau.
- khóa tự nhả khi kết nối đóng; lỗi nhả không được che lỗi của fn
- * Đồng bộ Edition.salePrice với các chiến dịch đang chạy:  1. chiến dịch quá hạn => EXPIRED;  2. mỗi ấn bản lấy giá THẤP NHẤT trong các chiến dịch đang chạy;  3. ấn bản có giá KM nhập tay (salePromotionId NULL) chỉ bị thay khi giá chiến dịch thấp hơn;  4. ấn bản hết chiến dịch => gỡ giá KM;  5. không tự bán lỗ: chiến dịch chưa xác nhận bán lỗ bị bỏ qua với ấn bản mà giá vốn (đã đổi do nhập hàng) cao hơn giá KM.
- editionId => { price, promotionId }
- giá nhập tay đang thấp hơn/bằng
- * DÙNG TRONG TRANSACTION ĐẶT HÀNG: chặn đơn mua vượt số suất còn lại của chiến dịch có hạn mức `maxQty` (flash sale). Khóa dòng Promotion (các đơn cùng chiến dịch chạy lần lượt), đếm số suất đã bán bằng đọc khóa (đọc bản mới nhất, không dùng snapshot), rồi ném 409 PROMO_QUOTA_EXCEEDED nếu tổng số lượng đơn này vượt phần còn lại. `items` = dòng hàng của báo giá (không gồm quà tặng).
- promotionId => số lượng đơn này lấy theo giá KM (cùng quy tắc nhận diện với insertOrderItems)


## BE/src/modules/reconcile/reconcile.service.js

- Đưa các giao dịch có trên sao kê nhưng thiếu trong hệ thống (webhook bị mất) qua đúng luồng webhook SePay; idempotent theo id giao dịch.

## BE/src/modules/refund/amount.js

- * Số tiền tối đa còn hoàn được cho giao dịch thanh toán của một đơn (hàm thuần). - không vượt quá giá trị đơn (khách chuyển dư thì phần dư đã có khoản hoàn OVERPAID riêng); - trừ phần đã hoàn qua khoản OVERPAID để không hoàn một khoản hai lần.

## BE/src/modules/refund/refund.batch.js

- Đánh dấu đã chuyển hàng loạt trong một transaction; khoản đã hoàn tất hoặc không tồn tại được bỏ qua (gọi lại không đổi gì).

## BE/src/modules/refund/refund.query.js

- Khoản hoàn của khách (không lộ số tài khoản, chỉ 4 số cuối).
- Admin xem đủ số tài khoản để chuyển khoản; mỗi lần xem ghi lịch sử.

## BE/src/modules/refund/refund.service.js

- * Giao dịch thanh toán chính của đơn (chỉ SUCCESS: các giao dịch REFUND_PENDING là khoản chuyển trùng/trễ đã có khoản hoàn riêng) kèm số tiền còn hoàn được cho việc hủy / hoàn hàng (xem refundableAmount).
- Khách nhập tài khoản nhận hoàn tiền (chỉ khoản của mình, chưa hoàn tất); số tài khoản lưu dạng mã hóa.

## BE/src/modules/returns/returns.amount.js

- Phí ship hoàn lại theo tỷ lệ số lượng trả / tổng số lượng của đơn; trả hết thì hoàn đủ phí ship.
- Phí khách đã trả để gửi sách về (lỗi do cửa hàng nên cửa hàng chịu), tối đa `cap`.

## BE/src/modules/returns/returns.service.js

- Lý do do cửa hàng (hoặc vận chuyển) gây ra: cửa hàng chịu phí ship hai chiều. Đổi ý (CHANGED_MIND) khách tự chịu ship, chỉ được hoàn tiền hàng.
- Khách yêu cầu đổi trả sách giấy lỗi / giao sai: đơn đã giao, còn trong hạn, mỗi đơn một yêu cầu.
- Tự duyệt khi thỏa hết: có ảnh, lý do cho phép, giá trị đơn trong hạn mức, khách ít yêu cầu đổi trả trong 90 ngày; không thì chờ nhân viên.
- * Nhận được sách khách gửi về: hàng vào chờ kiểm, thu hồi điểm/mã, tạo khoản hoàn. Lý do lỗi của cửa hàng/vận chuyển thì cửa hàng chịu mọi phí (đổi ý: chỉ hoàn tiền hàng): - hoàn tiền hàng (đã trừ giảm giá phân bổ) + phí ship chiều đi theo tỷ lệ số lượng trả (trả hết = hoàn đủ phí ship); - hoàn phí khách trả để gửi sách về (`shipBackFee` nhân viên nhập theo biên lai, tối đa RETURN_SHIP_BACK_REFUND_MAX) thành khoản riêng nguồn RETURN_SHIPBACK.
- Đổi ý: chỉ hoàn tiền hàng (đã trừ giảm giá phân bổ), phí ship khách đã trả không hoàn.
- trả hết: hoàn toàn bộ đơn gồm phí ship; COD đã thu tiền mặt hoàn theo totalAmount
- Yêu cầu đã duyệt nhưng khách không gửi hàng trong hạn thì hết hiệu lực.

## BE/src/modules/review/review.query.js

- Công khai: chỉ đánh giá VISIBLE; tên người đánh giá được rút gọn. Điểm trung bình luôn tính trực tiếp từ bảng Review nên sửa/xóa/ẩn có hiệu lực ngay.

## BE/src/modules/review/review.remind.js

- Nhắc đánh giá một lần cho mỗi đơn đã giao, chỉ các cuốn chưa đánh giá, còn trong thời hạn đánh giá.

## BE/src/modules/shipment/packing.batch.js

- Gom đơn chờ đóng gói theo lô. Thuần hàm: không đụng DB, dễ test.
- * @param {Array} orders  đơn (đã sắp theo confirmedAt): { orderId, orderCode, orderStatus, paymentMethod, totalAmount, confirmedAt, address, waybill } @param {Array} items   dòng hàng: { orderId, editionId, isbn, title, quantity } @returns {{ groups: Array, pickList: Array, orderCount: number, itemCount: number }}

## BE/src/modules/shipment/packing.query.js

- Đơn giao tận nhà đã thanh toán/xác nhận, chờ đóng gói. Đơn nhận tại quầy (PICKUP) không có vận đơn nên không gom ở đây.

## BE/src/modules/shipment/shipment.loss.js

- lỗi do bên vận chuyển: khách không mất lượt mã

## BE/src/modules/shipment/shipment.routes.js

- Gom đơn chờ đóng gói theo lô: nhóm theo tỉnh/quận để GHN lấy một lượt, kèm danh sách chọn hàng gộp theo ISBN

## BE/src/modules/shipment/shipment.service.js

- Demo: giả lập GHN lấy hàng → đang giao → đã giao (COD tự thu tiền), hoặc bàn giao tại quầy; đơn kết thúc COMPLETED.
- lastSyncAt != NULL nghĩa là đã có lần claim trước: tiến trình đó có thể đã tạo vận đơn bên GHN rồi mới chết trước khi ghi DB
- Hỏi GHN trước khi tạo nếu đây là lần thử lại (trong cùng lời gọi) hoặc lần claim lại sau một lần claim trước bị đứt giữa chừng
- => không tạo trùng vận đơn (và không để lại vận đơn mồ côi tính phí). Vận đơn GHN đã hủy (do ta hủy mồ côi trước đó) thì bỏ qua.
- tra cứu chỉ để tái sử dụng vận đơn GHN đã tạo: lỗi mạng thì coi như chưa có và tạo mới
- Đơn có thể bị hủy trong lúc chờ GHN: khóa đơn và kiểm tra lại, nếu không còn xử lý thì không gắn vận đơn (bên dưới sẽ hủy vận đơn mồ côi)
- Thời điểm GHN ghi nhận trạng thái hiện tại (log khớp trạng thái, rồi updated_date); không có/không hợp lệ thì dùng giờ hiện tại.
- * GHN báo vận đơn bị hủy trong khi đơn của ta vẫn đang xử lý (hủy từ cổng GHN, không phải do API hủy đơn của ta — hủy của ta đã đặt Shipment = CANCELLED trước nên không vào đây). Không tự tạo lại vận đơn (cần kiểm chứng GHN có cho trùng client_order_code không): ghi ngoại lệ + báo nhân viên để hủy đơn hoặc xử lý tay.
- Hàng của đơn về kho: cộng vào "chờ kiểm" và ghi nhật ký biến động (nhân viên kiểm rồi mới bán lại).
- hàng đã về kho: trả lượt mã (đúng một lần nhờ discountReturnedAt)

## BE/src/modules/supplier/supplier.query.js

- Danh sách đầu sách đã nhập từ nhà cung cấp này: suy ra từ các phiếu nhập đã xác nhận

## BE/src/modules/supplier/supplier.routes.js

- Nhân viên kho và quản trị viên đều quản lý nhà cung cấp (giả định, SRS chưa tách quyền)

## BE/src/modules/supplier/supplier.service.js

- Xóa nhà cung cấp: đã có phiếu nhập/phiếu đặt/được đặt làm mặc định => chỉ chuyển "Ngừng hợp tác".

## BE/src/routes/index.js

- phải đứng trước /api/admin (adminCatalogRouter chặn mọi đường dẫn không phải ADMIN)

## BE/src/server.js

- Danh mục tỉnh/quận/phường lấy từ API GHN: tự đồng bộ lần đầu (chạy nền) khi DB chưa có và đã cấu hình GHN_TOKEN

## BE/src/utils/date.js

- YYYY-MM-DD theo giờ Việt Nam (UTC+7).
- YYYYMMDD theo giờ Việt Nam (UTC+7) — khóa chống gửi trùng theo ngày.
- Giờ giao dịch ngân hàng `YYYY-MM-DD HH:mm:ss` (UTC+7) => Date; rỗng => hiện tại.
- Khoảng [start, end) theo ngày VN từ `from`/`to` (YYYY-MM-DD, `to` gồm cả ngày đó); mặc định 30 ngày gần nhất.
- Biểu thức SQL đổi cột UTC sang giờ VN (UTC+7).

## BE/src/utils/lookup.js

- Tìm theo tên (ai_ci => khớp không dấu), chưa có thì tạo; trả về id. `extra` là cột bổ sung khi tạo mới.

## BE/src/utils/pagination.js

- * Phân trang keyset, mới nhất trước: khóa sắp xếp (column, id) giảm dần, không đếm tổng, không OFFSET. Dùng `where`/`params` (rỗng ở trang đầu) + `orderBy` + `limit` trong câu SELECT, rồi `finish(rows)` => { items, nextCursor, pageSize }. Câu SELECT phải trả về hai cột có tên cuối của `column` và `id` (vd `o.createdAt` => `createdAt`).

## BE/src/utils/security.js

- Mã hóa AES-256-GCM → Buffer iv|tag|cipher (lưu VARBINARY), dùng cho số tài khoản ngân hàng.
- Thử khóa hiện tại rồi các khóa cũ (DATA_ENC_KEY_PREV) để xoay khóa không làm mất số tài khoản đã lưu.
- Mã dạng <prefix> + 8 ký tự ngẫu nhiên (không tuần tự).
- Mã chứng từ dạng <prefix><YYYYMMDD>-<8 hex>; 4 byte ngẫu nhiên để không trùng khi một ngày có hàng trăm chứng từ.
- Mã đơn dạng DH + 8 ký tự ngẫu nhiên.

## BE/src/utils/text.js

- Bỏ dấu tiếng Việt (kể cả đ/Đ).
- Bỏ gạch ngang/khoảng trắng; ISBN-10 hợp lệ (kể cả số kiểm tra X) đổi sang ISBN-13, còn lại giữ nguyên để nơi gọi tự báo sai.
- Từ khóa tìm kiếm trông giống ISBN => { like: chuỗi gõ dở để LIKE, as13: ISBN-13 tương ứng nếu gõ đủ một ISBN-10 hợp lệ }; không giống thì null.
- * Tìm theo tên không phụ thuộc collation: utf8mb4_0900_ai_ci bỏ qua hoa/thường và dấu nhưng có thể coi đ/Đ là chữ riêng (không khớp d), nên cột được đổi đ/Đ -> d/D bằng SQL và từ khóa được bỏ dấu (kể cả đ) bằng removeAccents; phần còn lại do collation ai_ci lo. Dùng cho cột TÊN (tên sách, người, nhà xuất bản...), không cần cho email / SĐT / ISBN / mã.
- => { sql: "(<col1 gấp đ> LIKE ? OR <col2 ...> LIKE ?)", params: [...] } (đã bọc ngoặc, ghép được bằng AND / OR).
- SĐT Việt Nam về dạng E.164 (+84xxxxxxxxx); không phải SĐT hợp lệ thì trả null.

## FE/src/components/AddressForm.tsx

- Lưu vào sổ địa chỉ (thành viên): tạo mới, hoặc sửa nếu có `initial`.
- Khách vãng lai: không gọi API, chỉ trả địa chỉ nhập tay cho form cha.

## FE/src/components/AddressPicker.tsx

- Chọn địa chỉ từ sổ địa chỉ hoặc thêm mới ngay tại chỗ. `value` rỗng = dùng địa chỉ đầu tiên (mặc định).

## FE/src/components/FollowButton.tsx

- Nút theo dõi tác giả / bộ sách (khách chưa đăng nhập thấy nút dẫn tới trang đăng nhập).

## FE/src/components/GiftStrip.tsx

- Các chương trình tặng quà kèm đang chạy (công khai).

## FE/src/components/PreorderButton.tsx

- Đăng ký nhận thông báo khi sách hết hàng có lại.

## FE/src/components/QtyStepper.tsx

- Ô chọn số lượng: nút −/+ và nhập tay, luôn kẹp trong [min, max].
- Khi đang gõ giữ nguyên chuỗi người dùng nhập (cho phép xóa hết rồi gõ lại); rời ô thì quay về giá trị hợp lệ.

## FE/src/components/Turnstile.tsx

- * Cloudflare Turnstile. Token chỉ dùng được MỘT lần: sau mỗi lần gửi lên BE, tăng `resetKey` để lấy token mới. Không có `siteKey` (BE tắt Turnstile hoặc dev) thì không hiển thị gì và không có token.

## FE/src/components/ui.tsx

- Ảnh QR chuyển khoản dùng chung cho đơn hàng.

## FE/src/labels.ts

- Nhãn tiếng Việt cho các trạng thái trả về từ BE. Khóa lạ thì hiển thị nguyên mã.

## FE/src/pages/BookDetail.tsx

- ---------------------------------------------------------------- Tab "Thông tin chi tiết"
- ---------------------------------------------------------------- Tab "Mô tả"
- ---------------------------------------------------------------- Tab "Đánh giá"
- ---------------------------------------------------------------- Khối mua hàng
- * Chọn số lượng, thêm vào giỏ, mua ngay, đọc thử, yêu thích. Thêm vào giỏ KHÔNG chuyển trang: người dùng ở lại để chọn thêm sách; "Mua ngay" mới đi thẳng tới giỏ. Cha gắn key theo editionId nên số lượng/thông báo tự reset khi đổi ấn bản.
- tối đa cho ấn bản này (BE tính theo tồn kho và giới hạn mỗi dòng)
- ---------------------------------------------------------------- Trang

## FE/src/pages/Checkout.tsx

- Phần tóm tắt tiền của báo giá, dùng chung cho thành viên và khách vãng lai.
- Sách giấy cho phép mua không cần tài khoản.
- COD không dùng được (vượt hạn mức, bị khóa) thì tự chuyển sang chuyển khoản

## FE/src/pages/ContactPage.tsx

- Trang liên hệ công khai: khách chưa đăng nhập vẫn gửi được (BE tự gắn đơn nếu đúng chủ đơn / đúng SĐT).

## FE/src/pages/Unsubscribe.tsx

- Liên kết "Hủy đăng ký" trong email khuyến mãi: gọi BE ngay khi mở trang, không cần đăng nhập.

## FE/src/pages/account/Security.tsx

- Xác thực 2 lớp (TOTP) cho nhân viên / quản trị. BE không trả trạng thái 2FA trong /auth/me nên trạng thái suy ra từ mã lỗi 409.

## FE/src/pages/admin/screen/ActionDialog.tsx

- ISO (UTC) → giá trị cho <input type="datetime-local"> theo giờ Việt Nam.
- datetime-local (giờ VN) → ISO có múi giờ +07:00.
- Ô chọn ấn bản: gõ tên/ISBN để tìm trong kho, hoặc dán thẳng UUID.

## FE/src/pages/admin/screen/DataTable.tsx

- Chọn nhiều dòng (giữ qua các trang). `enabled` quyết định dòng nào được chọn.
- Ô lọc hiển thị ngay dưới tiêu đề của cột (theo id cột); trả null nếu cột không lọc được.
- Có khóa này thì ẩn/hiện cột được ghi nhớ trên trình duyệt.
- bỏ qua: trình duyệt chặn lưu trữ

## FE/src/pages/admin/screen/VoucherDetail.tsx

- Số thực nhận từng dòng: mặc định bằng số trên phiếu, người nhận kho sửa theo thực tế

## FE/src/pages/admin/screen/screens.ts

- để trống thì gửi null (vd gỡ nhóm khách)
- Bộ lọc dạng chọn gắn vào cột tương ứng (lọc ngay dưới tiêu đề cột); bộ lọc không có cột (ngày, tồn kho...) vẫn ở thanh trên.

## FE/src/pages/guest/GuestCheckout.tsx

- Mua sách giấy không cần tài khoản: nhập thông tin → xác nhận SĐT bằng OTP → đặt đơn.

## FE/src/pages/guest/GuestLookup.tsx

- Tra cứu đơn của khách vãng lai: mã đơn + SĐT đặt hàng → OTP → vào trang đơn.

## FE/src/pages/guest/GuestOrder.tsx

- Xem / thanh toán / hủy / sửa địa chỉ đơn của khách vãng lai bằng token trong link (email xác nhận hoặc sau tra cứu OTP).

## FE/src/types.ts

- Ngày dự kiến có hàng (YYYY-MM-DD)
- Số cuốn tối đa thêm được vào giỏ (≤ tồn kho, ≤ giới hạn mỗi dòng)
- Địa chỉ nhập tay của khách vãng lai (không lưu vào sổ địa chỉ); BE tự tra tên tỉnh/quận/phường theo mã GHN.

## FE/src/vite-env.d.ts

- / <reference types="vite/client" />
