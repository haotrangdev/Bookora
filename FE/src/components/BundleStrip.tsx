import { useBundles } from '../hooks';
import BundleCard from './BundleCard';

export default function BundleStrip({ workId }: { workId: string }) {
  const { data } = useBundles(workId);
  if (!data?.length) return null;
  return (
    <>
      <h2 className="mb-3 mt-10 text-xl font-bold">🎁 Mua theo combo tiết kiệm hơn</h2>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {data.map((b) => (
          <BundleCard key={b.bundleId} b={b} />
        ))}
      </div>
    </>
  );
}
