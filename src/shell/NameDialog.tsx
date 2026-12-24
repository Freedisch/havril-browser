import { FormEvent, useLayoutEffect, useRef, useState } from 'react';

export interface NameRequest {
  title: string;
  initialName?: string;
  submit(name: string): Promise<void>;
}

export function NameDialog({ request, onClose }: { request: NameRequest; onClose(): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(request.initialName ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useLayoutEffect(() => {
    dialog.current?.showModal();
    input.current?.select();
  }, []);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving || !name.trim()) return;
    setSaving(true);
    try {
      await request.submit(name.trim());
      onClose();
    } catch {
      setError('Couldn’t save the name. Try again.');
      setSaving(false);
    }
  };

  return <dialog ref={dialog} className="name-dialog" aria-labelledby="name-title"
    onCancel={(event) => { event.preventDefault(); if (!saving) onClose(); }}>
    <form onSubmit={submit}>
      <label id="name-title" htmlFor="item-name">{request.title}</label>
      <input id="item-name" ref={input} value={name} onChange={(event) => setName(event.target.value)} />
      {error && <span role="alert">{error}</span>}
      <div>
        <button type="button" disabled={saving} onClick={onClose}>Cancel</button>
        <button type="submit" disabled={saving || !name.trim()}>{request.initialName ? 'Save' : 'Create'}</button>
      </div>
    </form>
  </dialog>;
}
