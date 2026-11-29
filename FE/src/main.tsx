import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App } from './App';
import { DialogsProvider } from './components/Dialogs';
import { ToastProvider } from './components/Toast';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } })}>
    <BrowserRouter>
      <DialogsProvider>
        <ToastProvider>
          <App />
        </ToastProvider>
      </DialogsProvider>
    </BrowserRouter>
  </QueryClientProvider>,
);
