import { Link } from 'react-router-dom';
import BundleCard from '../components/BundleCard';
import { useBundles } from '../hooks';

export default function Bundles() {
  const { data, isLoading } = useBundles();
  return (
    <>
      <div className="mb-6 rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-700 p-8 text-white shadow-lg">
        <h1 className="text-3xl font-extrabold">🎁 Combo sách</h1>
        <p className="mt-2 max-w-xl text-emerald-50">
          Mua trọn bộ, giá tốt hơn mua lẻ. Thêm cả combo vào giỏ chỉ với một lần bấm; giảm giá tự áp dụng khi thanh toán.
        </p>
      </div>
      {isLoading ? (
        <div className="h-64 animate-pulse rounded-2xl bg-stone-200" />
      ) : !data?.length ? (
        <p className="py-16 text-center text-stone-500">
          Chưa có combo nào đang mở bán.{' '}
          <Link to="/sale" className="text-amber-700">
            Xem sách đang giảm giá
          </Link>
        </p>
      ) : (
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {data.map((b) => (
            <BundleCard key={b.bundleId} b={b} />
          ))}
        </div>
      )}
    </>
  );
}
