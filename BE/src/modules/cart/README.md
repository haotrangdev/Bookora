# cart

- giỏ khách vãng lai (cookie) + thành viên, gộp giỏ
- `GET /api/cart` trả giỏ + cảnh báo từng dòng
- giới hạn/dòng chỉ theo `CART_MAX_QTY_PER_LINE` (trần kỹ thuật `QTY_CEILING` = 100000 ở zod và CHECK DB)

## File chính

`cart.service.js`
