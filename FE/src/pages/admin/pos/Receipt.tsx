import { dt, num, vnd } from '../../../format';
import Modal from './Modal';
import { methodName, type Sale } from './lib';

type Props = { sale: Sale; paid?: number; onClose: () => void };

export default function Receipt({ sale, paid, onClose }: Props) {
  const change = paid && paid > sale.totalAmount ? paid - sale.totalAmount : 0;
  return (
    <Modal title="Hóa đơn" onClose={onClose}>
      <div id="receipt" className="mx-auto w-full max-w-[300px] space-y-3 font-mono text-xs">
        <div className="text-center">
          <p className="text-base font-bold">BOOKORA</p>
          <p>{sale.saleCode}</p>
          <p>{dt(sale.createdAt)}</p>
          <p>Thu ngân: {sale.staffName}</p>
          {sale.customerName && <p>Khách: {sale.customerName}</p>}
        </div>
        <table className="w-full border-y border-dashed">
          <tbody>
            {sale.items?.map((i) => (
              <tr key={i.editionId} className="align-top">
                <td className="py-1 pr-2">
                  {i.title}
                  <br />
                  {i.quantity} × {num(i.unitPrice)}
                </td>
                <td className="py-1 text-right">{num(i.lineTotal)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="space-y-0.5">
          {Number(sale.discountAmount) > 0 && (
            <p className="flex justify-between">
              <span>Giảm giá combo</span>
              <span>-{vnd(Number(sale.discountAmount))}</span>
            </p>
          )}
          <p className="flex justify-between text-sm font-bold">
            <span>TỔNG</span>
            <span>{vnd(sale.totalAmount)}</span>
          </p>
          <p className="flex justify-between">
            <span>Thanh toán</span>
            <span>{methodName(sale.paymentMethod)}</span>
          </p>
          {sale.paymentMethod === 'CASH' && paid ? (
            <>
              <p className="flex justify-between">
                <span>Khách đưa</span>
                <span>{vnd(paid)}</span>
              </p>
              <p className="flex justify-between">
                <span>Tiền thừa</span>
                <span>{vnd(change)}</span>
              </p>
            </>
          ) : null}
          {sale.status !== 'COMPLETED' && <p className="pt-1 text-center font-bold">ĐÃ HỦY</p>}
        </div>
        <p className="text-center">Cảm ơn quý khách!</p>
      </div>
      <div className="mt-5 flex gap-2 print:hidden">
        <button onClick={() => window.print()} className="flex-1 rounded-lg border py-2 text-sm hover:bg-stone-50">
          🖨 In hóa đơn
        </button>
        <button autoFocus onClick={onClose} className="flex-1 rounded-lg bg-amber-700 py-2 text-sm font-semibold text-white">
          Bán tiếp
        </button>
      </div>
    </Modal>
  );
}
