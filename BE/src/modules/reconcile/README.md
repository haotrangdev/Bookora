# reconcile

đối soát SePay (admin): so sao kê ngân hàng với giao dịch hệ thống, replay webhook bị mất, báo cáo bất thường, tổng hợp theo ngày, đối soát tiền COD với GHN (`cod.service.js`/`cod.query.js`, `/api/admin/reconcile/cod/*`), job `reconcile-daily` (`reconcile.jobs.js`, `RECONCILE_AUTO`, ngoại lệ `RECONCILE_MISMATCH`)

## File chính

`reconcile.query.js`, `reconcile.service.js`
