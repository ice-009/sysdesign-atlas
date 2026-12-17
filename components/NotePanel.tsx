'use client';

import { useEffect, useRef, useState } from 'react';
import { useSession } from 'next-auth/react';
import Link from 'next/link';
import { motion } from 'motion/react';
import { IconNote } from './Icons';

export default function NotePanel({ slug, section }: { slug: string; section: string }) {
  const { status } = useSession();
  const [body, setBody] = useState('');
  const [state, setState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [limitMsg, setLimitMsg] = useState<string | null>(null);
  const edit = useRef<(text: string) => void>(() => {});
  const [error, setError] = useState('');

  useEffect(() => {
    if (status !== 'authenticated') return;
    let active = true;
    let revision = 0;
    let dirty = false;
    let saving = false;
    let draft = '';
    let timer: ReturnType<typeof setTimeout> | undefined;
    let read = 0;
    setBody('');
    setError('');
    setLimitMsg(null);
    setState('idle');

    async function refresh() {
      if (dirty || saving || document.hidden) return;
      const request = ++read;
      const before = revision;
      try {
        const response = await fetch('/api/notes?slug=' + encodeURIComponent(slug), { cache: 'no-store' });
        if (!response.ok) throw new Error();
        const { note } = await response.json();
        if (!active || request !== read || revision !== before) return;
        setBody(note ?? '');
        setError('');
      } catch {
        if (active && request === read && revision === before) setError('Couldn’t refresh this note.');
      }
    }

    async function save() {
      if (!dirty || saving) return;
      saving = true;
      const sent = revision;
      try {
        const response = await fetch('/api/notes', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ slug, section, body: draft }),
          keepalive: true,
        });
        if (response.status === 402) {
          const data = await response.json();
          if (active && revision === sent) {
            setLimitMsg(data.message ?? 'Note limit reached.');
            setState('idle');
          }
          return;
        }
        if (!response.ok) throw new Error();
        if (sent === revision) {
          dirty = false;
          if (active) {
            setState('saved');
            setError('');
            setLimitMsg(null);
          }
        }
      } catch {
        if (active && revision === sent) {
          setState('idle');
          setError('Note unsaved. Reconnect or edit to retry.');
        }
      } finally {
        saving = false;
        if (sent !== revision) void save();
      }
    }

    edit.current = (text) => {
      draft = text;
      revision++;
      dirty = true;
      setBody(text);
      setState('saving');
      setError('');
      clearTimeout(timer);
      timer = setTimeout(save, 700);
    };
    const resume = () => dirty ? void save() : void refresh();
    const visibility = () => document.hidden ? void save() : resume();
    void refresh();
    window.addEventListener('focus', resume);
    window.addEventListener('online', resume);
    document.addEventListener('visibilitychange', visibility);
    const poll = window.setInterval(refresh, 30000);
    return () => {
      active = false;
      clearTimeout(timer);
      clearInterval(poll);
      window.removeEventListener('focus', resume);
      window.removeEventListener('online', resume);
      document.removeEventListener('visibilitychange', visibility);
      void save();
    };
  }, [slug, section, status]);

  if (status === 'loading') return null;

  if (status !== 'authenticated') {
    return (
      <div
        className="mt-12 rounded-xl border border-dashed p-5 text-center"
        style={{ borderColor: 'var(--border-strong)' }}
      >
        <IconNote size={20} className="mx-auto mb-2" />
        <p className="text-[14px]" style={{ color: 'var(--text-soft)' }}>
          <Link href="/signup" className="font-semibold" style={{ color: 'var(--accent-text)' }}>
            Create a free account
          </Link>{' '}
          to keep private notes on this topic and sync progress across devices.
        </p>
      </div>
    );
  }

  return (
    <section className="mt-12">
      <div className="mb-2 flex items-center gap-2">
        <IconNote size={15} />
        <h2 className="text-[14px] font-bold" style={{ color: 'var(--text)' }}>
          Your notes
        </h2>
        {state !== 'idle' && (
          <motion.span
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className="text-[11.5px]"
            style={{ color: state === 'saved' ? '#4ade80' : 'var(--text-dim)' }}
          >
            {state === 'saving' ? 'Saving…' : 'Saved'}
          </motion.span>
        )}
      </div>
      {error && <p role="status">{error}</p>}
      {limitMsg && (
        <div
          className="mb-2 flex flex-wrap items-center gap-2 rounded-lg px-3 py-2 text-[13px]"
          style={{ background: 'color-mix(in srgb,#fbbf24 12%,transparent)', color: '#fbbf24' }}
        >
          {limitMsg}
          <Link href="/pricing" className="font-bold underline">
            See plans
          </Link>
        </div>
      )}
      <textarea
        value={body}
        onChange={(e) => edit.current(e.target.value)}
        placeholder="What did your own design miss? Log the gap — that becomes your real curriculum."
        rows={5}
        className="w-full resize-y rounded-xl border p-3.5 font-mono text-[13.5px] leading-relaxed outline-none transition-colors focus:border-[var(--accent)]"
        style={{
          borderColor: 'var(--border)',
          background: 'var(--bg-soft)',
          color: 'var(--text)',
        }}
      />
    </section>
  );
}
