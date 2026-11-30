import { useLayoutEffect, useRef, useState } from 'react';

export default function OutreachBodyEditor({ value, onChange, ...textareaProps }) {
  const editor = useRef(null);
  const restoreSelection = useRef(null);
  const [showToolbar, setShowToolbar] = useState(false);

  useLayoutEffect(() => {
    const field = editor.current;
    if (!field || !restoreSelection.current) return;
    const [start, end] = restoreSelection.current;
    restoreSelection.current = null;
    field.focus();
    field.setSelectionRange(start, end);
  }, [value]);

  function updateToolbar({ currentTarget: field }) {
    setShowToolbar(Boolean(field.value.slice(field.selectionStart, field.selectionEnd).trim()));
  }

  function formatSelection(marker) {
    const field = editor.current;
    if (!field) return;
    const { selectionStart: start, selectionEnd: end } = field;
    const selection = value.slice(start, end);
    if (!selection.trim()) return;
    const wrapped = start >= 2 && value.slice(start - 2, start) === marker && value.slice(end, end + 2) === marker;
    const from = wrapped ? start - 2 : start;
    const to = wrapped ? end + 2 : end;
    const multipleLines = /[\r\n]/.test(selection);
    const replacement = wrapped ? selection : selection.replace(/[^\r\n]+/g, line => line.trim() ? marker + line + marker : line);
    const insideMarkers = !wrapped && !multipleLines;
    restoreSelection.current = [from + (insideMarkers ? 2 : 0), from + replacement.length - (insideMarkers ? 2 : 0)];
    onChange(value.slice(0, from) + replacement + value.slice(to));
  }

  return (
    <div className="relative" onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) setShowToolbar(false);
    }} onKeyDown={event => {
      if (event.key === 'Escape') setShowToolbar(false);
    }}>
      <textarea
        {...textareaProps}
        ref={editor}
        value={value}
        onChange={event => {
          setShowToolbar(false);
          onChange(event.target.value);
        }}
        onSelect={updateToolbar}
        onPointerUp={updateToolbar}
        onKeyUp={updateToolbar}
      />
      {showToolbar && <div role="group" aria-label="Selected text formatting"
        className="absolute right-2 top-2 z-10 flex gap-1 rounded-lg border border-zinc-700 bg-zinc-900 p-1 shadow-lg"
        onPointerDown={event => event.preventDefault()}>
        <button type="button" onClick={() => formatSelection('**')}
          className="rounded px-2.5 py-1 text-xs font-bold text-zinc-100 hover:bg-zinc-700 focus-visible:outline focus-visible:outline-yellow-400">Bold</button>
        <button type="button" onClick={() => formatSelection('==')}
          className="rounded px-2.5 py-1 text-xs font-medium text-yellow-300 hover:bg-zinc-700 focus-visible:outline focus-visible:outline-yellow-400">Highlight</button>
      </div>}
    </div>
  );
}
