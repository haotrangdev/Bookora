import { createContext, useCallback, useContext, useState, type FormEvent, type ReactNode } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { btn, btnGhost, input } from './ui';
import { LineEditor, linesValid, type Cols, type Line } from './LineEditor';

type AskField = {
  name: string;
  label: string;
  type?: 'text' | 'number' | 'date' | 'password' | 'textarea' | 'select' | 'lines';
  lineCols?: Cols;
  defaultLines?: Line[];
  options?: [string, string][];
  required?: boolean;
  minLength?: number;
  placeholder?: string;
  defaultValue?: string;
};
type AskOpts = { title: string; message?: string; fields: AskField[]; submit?: string };
type ConfirmOpts = { title: string; message?: string; danger?: boolean };
type Values = Record<string, string>;
export type AskResult = Values & { lines?: never };
export const parseLines = (json: string): Line[] => (json ? (JSON.parse(json) as Line[]) : []);
type Req = { kind: 'ask'; opts: AskOpts; resolve: (v: Values | null) => void } | { kind: 'confirm'; opts: ConfirmOpts; resolve: (v: boolean) => void };

type Api = { ask: (o: AskOpts) => Promise<Values | null>; confirm: (title: string, o?: Omit<ConfirmOpts, 'title'>) => Promise<boolean> };
const Ctx = createContext<Api>({ ask: async () => null, confirm: async () => false });
export const useDialogs = () => useContext(Ctx);

export function DialogsProvider({ children }: { children: ReactNode }) {
  const [req, setReq] = useState<Req | null>(null);
  const [lineVals, setLineVals] = useState<Record<string, Line[]>>({});
  const [formErr, setFormErr] = useState('');
  const ask = useCallback(
    (opts: AskOpts) =>
      new Promise<Values | null>((resolve) => {
        setLineVals(Object.fromEntries(opts.fields.filter((f) => f.type === 'lines').map((f) => [f.name, f.defaultLines ?? []])));
        setFormErr('');
        setReq({ kind: 'ask', opts, resolve });
      }),
    [],
  );
  const confirm = useCallback(
    (title: string, o: Omit<ConfirmOpts, 'title'> = {}) => new Promise<boolean>((resolve) => setReq({ kind: 'confirm', opts: { title, ...o }, resolve })),
    [],
  );

  const close = (value: Values | boolean | null) => {
    if (req?.kind === 'ask') req.resolve(value as Values | null);
    else if (req) req.resolve(value === true);
    setReq(null);
  };
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (req?.kind === 'confirm') return close(true);
    const bad = req?.opts.fields.find((f) => f.type === 'lines' && f.required && !linesValid(lineVals[f.name] ?? [], f.lineCols));
    if (bad) return setFormErr(`Cần ít nhất một dòng hợp lệ ở "${bad.label}"`);
    const vals = Object.fromEntries([...new FormData(e.currentTarget)].map(([k, v]) => [k, String(v).trim()]));
    for (const [k, v] of Object.entries(lineVals)) vals[k] = JSON.stringify(v);
    close(vals);
  };

  return (
    <Ctx.Provider value={{ ask, confirm }}>
      {children}
      <Dialog.Root open={!!req} onOpenChange={(o) => !o && close(req?.kind === 'ask' ? null : false)}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-[60] bg-stone-900/50 backdrop-blur-[2px]" />
          <Dialog.Content
            className={`fixed left-1/2 top-1/2 z-[60] w-[calc(100%-2rem)] ${req?.kind === 'ask' && req.opts.fields.some((f) => f.type === 'lines') ? 'max-w-3xl' : 'max-w-md'} max-h-[90vh] overflow-y-auto -translate-x-1/2 -translate-y-1/2 rounded-2xl bg-white p-5 shadow-2xl`}
            aria-describedby={undefined}
          >
            {req && (
              <form onSubmit={submit} className="space-y-3">
                <Dialog.Title className="font-semibold">{req.opts.title}</Dialog.Title>
                {req.opts.message && <p className="whitespace-pre-line text-sm text-stone-600">{req.opts.message}</p>}
                {req.kind === 'ask' &&
                  req.opts.fields.map((f, i) =>
                    f.type === 'lines' ? (
                      <div key={f.name} className="text-sm">
                        <span className="mb-1 block text-stone-600">{f.label}</span>
                        <LineEditor lines={lineVals[f.name] ?? []} onChange={(l) => setLineVals({ ...lineVals, [f.name]: l })} cols={f.lineCols} />
                      </div>
                    ) : (
                      <label key={f.name} className="block text-sm">
                        <span className="mb-1 block text-stone-600">{f.label}</span>
                        {f.type === 'select' ? (
                          <select name={f.name} defaultValue={f.defaultValue} className={input}>
                            {f.options?.map(([v, t]) => (
                              <option key={v} value={v}>
                                {t}
                              </option>
                            ))}
                          </select>
                        ) : f.type === 'textarea' ? (
                          <textarea
                            name={f.name}
                            required={f.required}
                            minLength={f.minLength}
                            placeholder={f.placeholder}
                            defaultValue={f.defaultValue}
                            rows={3}
                            className={input}
                            autoFocus={i === 0}
                          />
                        ) : (
                          <input
                            name={f.name}
                            type={f.type ?? 'text'}
                            step={f.type === 'number' ? 'any' : undefined}
                            required={f.required}
                            minLength={f.minLength}
                            placeholder={f.placeholder}
                            defaultValue={f.defaultValue}
                            className={input}
                            autoFocus={i === 0}
                          />
                        )}
                      </label>
                    ),
                  )}
                {formErr && <p className="text-sm text-red-600">{formErr}</p>}
                <div className="flex justify-end gap-2 pt-1">
                  <button type="button" className={btnGhost} onClick={() => close(req.kind === 'ask' ? null : false)}>
                    Hủy
                  </button>
                  <button
                    type="submit"
                    className={req.kind === 'confirm' && req.opts.danger ? 'rounded bg-red-600 px-4 py-2 text-sm text-white' : btn}
                    autoFocus={req.kind === 'confirm'}
                  >
                    {req.kind === 'ask' ? (req.opts.submit ?? 'Xác nhận') : 'Đồng ý'}
                  </button>
                </div>
              </form>
            )}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </Ctx.Provider>
  );
}
