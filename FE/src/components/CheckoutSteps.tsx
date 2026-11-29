const STEPS = ['Giỏ hàng', 'Giao hàng & thanh toán', 'Hoàn tất'];

export default function CheckoutSteps({ current }: { current: 0 | 1 | 2 }) {
  return (
    <ol className="mx-auto mb-6 flex max-w-2xl items-center text-sm">
      {STEPS.map((s, i) => (
        <li key={s} className="flex flex-1 items-center last:flex-none">
          <span
            className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-bold ${i <= current ? 'bg-amber-600 text-white' : 'bg-stone-200 text-stone-500'}`}
          >
            {i < current ? '✓' : i + 1}
          </span>
          <span className={`ml-2 hidden sm:inline ${i === current ? 'font-semibold text-stone-800' : 'text-stone-500'}`}>{s}</span>
          {i < STEPS.length - 1 && <span className={`mx-3 h-0.5 flex-1 rounded ${i < current ? 'bg-amber-600' : 'bg-stone-200'}`} />}
        </li>
      ))}
    </ol>
  );
}
