# pos

bán tại quầy (trừ kho trực tiếp); chốt ca `PosShift` (`pos.shift.js`: mở/chốt ca, chênh lệch tiền mặt, báo cáo theo thu ngân `GET /api/admin/pos/shift-report`; không bán khi chưa mở ca; chia nhiều phương thức: body `payments[]` thay `paymentMethod`, `PosSale.paymentMethod = MIXED`, tiền thu ở `PosSalePayment`, hoàn tiền chia tiền mặt theo tỷ lệ (`PosSaleReturn.cashAmount`); giảm tay `discount { amount, reason }` cần quyền `pos.discount`, tối đa `POS_DISCOUNT_MAX_PERCENT`% sau combo, `GET /api/staff/pos/discount-policy`)

## File chính

`pos.service.js`

Giá khuyến mãi theo sách (`Edition.salePrice`) áp ở quầy như online; dòng bán lưu `promotionId`, bán vượt hạn mức suất `Promotion.maxQty` (tính chung đơn online và hóa đơn quầy chưa hủy) bị chặn `PROMO_QUOTA_EXCEEDED`.
