'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

/* [ and ] step to the previous and next topic — the same keys as the Mac and
   iPad app, so moving between the two never means relearning. */
export default function TopicKeys({ prev, next }: { prev?: string; next?: string }) {
  const router = useRouter();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const typing = !!el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable);
      if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
      const href = e.key === '[' ? prev : e.key === ']' ? next : undefined;
      if (!href) return;
      e.preventDefault();
      router.push(href);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [prev, next, router]);

  return null;
}
