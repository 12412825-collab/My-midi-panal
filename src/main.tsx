import { createRoot } from 'react-dom/client';
import { App } from './App';

const element = document.getElementById('root');
if (!element) throw new Error('Studio root missing');
createRoot(element).render(<App />);
