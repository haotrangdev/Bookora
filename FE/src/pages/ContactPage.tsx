import { useSearchParams } from 'react-router-dom';
import SupportForm from '../components/SupportForm';

export default function ContactPage() {
  const [sp] = useSearchParams();
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <h1 className="text-2xl font-bold">Liên hệ chăm sóc khách hàng</h1>
      <SupportForm orderCode={sp.get('orderCode') ?? undefined} />
    </div>
  );
}
