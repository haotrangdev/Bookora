# auth

- đăng ký/đăng nhập, Google, Facebook, quên MK, hồ sơ
- khách vãng lai: `findOrCreateGuest` (`auth.guest.js`, tài khoản `GUEST` khóa theo SĐT E.164, không đăng nhập được, email thật ở `Customer.contactEmail`)
- nâng cấp GUEST tại chỗ (giữ `Customer`/đơn): link `POST /api/auth/claim-account` (token `CLAIM_GUEST`, có trong email xác nhận đơn và khi đăng ký trùng email), Google cùng email xác minh nâng cấp ngay, Facebook chỉ gửi link
- SĐT trùng không tự gộp, ghi `ExceptionItem GUEST_PHONE_CONFLICT`
- tắt bằng `GUEST_UPGRADE_ENABLED`

## File chính

- `auth.service.js`
- `auth.consent.js` (`ConsentLog` chỉ ghi thêm: điều khoản có phiên bản + đồng ý quảng cáo tách riêng; `GET|PUT /api/auth/me/consents`)
- `auth.privacy.js` (xuất dữ liệu `POST /api/auth/me/export`, xóa/ẩn danh `DELETE /api/auth/me`, chặn khi còn đơn/công nợ/hoàn tiền/số dư)
- `auth.google.js`
- `auth.facebook.js`
- `auth.totp.js` (2FA TOTP tự chọn cho STAFF/ADMIN)
