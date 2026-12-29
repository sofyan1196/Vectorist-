import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import './index.css';

function syncCanonicalSeoMeta(): void {
  if (typeof window === 'undefined' || !document.head) return;
  const canonicalHref = `${window.location.origin}${window.location.pathname}`;

  let canonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (!canonical) {
    canonical = document.createElement('link');
    canonical.rel = 'canonical';
    document.head.appendChild(canonical);
  }
  canonical.href = canonicalHref;

  let ogUrl = document.querySelector<HTMLMetaElement>('meta[property="og:url"]');
  if (!ogUrl) {
    ogUrl = document.createElement('meta');
    ogUrl.setAttribute('property', 'og:url');
    document.head.appendChild(ogUrl);
  }
  ogUrl.content = canonicalHref;

  const absoluteCover = `${window.location.origin}/og-cover.jpg`;
  const ogImg = document.querySelector<HTMLMetaElement>('meta[property="og:image"]');
  if (ogImg) ogImg.content = absoluteCover;
  const twImg = document.querySelector<HTMLMetaElement>('meta[name="twitter:image"]');
  if (twImg) twImg.content = absoluteCover;
}

syncCanonicalSeoMeta();

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);
