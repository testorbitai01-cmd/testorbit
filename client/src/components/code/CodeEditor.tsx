import { useEffect, useRef } from 'react';
import { indentWithTab } from '@codemirror/commands';
import { cpp } from '@codemirror/lang-cpp';
import { html } from '@codemirror/lang-html';
import { java } from '@codemirror/lang-java';
import { javascript } from '@codemirror/lang-javascript';
import { python } from '@codemirror/lang-python';
import { SQLite, sql } from '@codemirror/lang-sql';
import { xml } from '@codemirror/lang-xml';
import { StreamLanguage, type LanguageSupport } from '@codemirror/language';
import { csharp, kotlin } from '@codemirror/legacy-modes/mode/clike';
import { r } from '@codemirror/legacy-modes/mode/r';
import { ruby } from '@codemirror/legacy-modes/mode/ruby';
import { Compartment, EditorState, type Extension } from '@codemirror/state';
import { oneDark } from '@codemirror/theme-one-dark';
import { EditorView, keymap } from '@codemirror/view';
import { basicSetup } from 'codemirror';
import { MAX_ANSWER_TEXT, type CodeLanguage } from '@test-orbit/shared';

function languageExtension(language: CodeLanguage): LanguageSupport | Extension {
  switch (language) {
    case 'python3':
      return python();
    case 'java':
      return java();
    case 'c':
    case 'cpp':
      return cpp();
    case 'csharp':
      return StreamLanguage.define(csharp);
    case 'kotlin':
      return StreamLanguage.define(kotlin);
    case 'ruby':
      return StreamLanguage.define(ruby);
    case 'r':
      return StreamLanguage.define(r);
    case 'sql':
      return sql({ dialect: SQLite });
    case 'javascript':
      return javascript();
    case 'typescript':
      return javascript({ typescript: true });
    case 'html':
      return html();
    case 'xml':
      return xml();
  }
}

const layout = EditorView.theme({
  '&': { fontSize: '13.5px' },
  '.cm-scroller': { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', lineHeight: '1.6' },
  '.cm-content': { padding: '10px 0' },
  '&.cm-focused': { outline: 'none' },
});

/** Never let the code grow past what the server accepts (the save would be refused). */
const lengthLimit = (max: number) => EditorState.transactionFilter.of((tr) => (tr.docChanged && tr.newDoc.length > max ? [] : tr));

/**
 * Code editor (CodeMirror 6): syntax highlighting for every coding language, line numbers, bracket
 * matching, auto-indent, search, undo history and Tab to indent (Esc then Tab leaves the editor).
 * Controlled: `value` replaces the text only when it differs from what the editor holds.
 */
export function CodeEditor({
  value,
  onChange,
  language,
  readOnly = false,
  ariaLabel,
  minHeight = 280,
  maxLength = MAX_ANSWER_TEXT,
}: {
  value: string;
  onChange?: (value: string) => void;
  language: CodeLanguage;
  readOnly?: boolean;
  ariaLabel: string;
  minHeight?: number;
  maxLength?: number;
}) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const languageSlot = useRef(new Compartment());
  const readOnlySlot = useRef(new Compartment());
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  // Create once; later prop changes are applied as transactions below.
  useEffect(() => {
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: value,
        extensions: [
          basicSetup,
          keymap.of([indentWithTab]),
          oneDark,
          layout,
          lengthLimit(maxLength),
          EditorView.theme({ '.cm-content, .cm-gutter': { minHeight: `${minHeight}px` } }),
          EditorView.contentAttributes.of({ 'aria-label': ariaLabel }),
          languageSlot.current.of(languageExtension(language)),
          readOnlySlot.current.of([EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly)]),
          EditorView.updateListener.of((u) => {
            if (u.docChanged) onChangeRef.current?.(u.state.doc.toString());
          }),
        ],
      }),
    });
    view.current = v;
    return () => {
      v.destroy();
      view.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- created once; updates below
  }, []);

  useEffect(() => {
    view.current?.dispatch({ effects: languageSlot.current.reconfigure(languageExtension(language)) });
  }, [language]);

  useEffect(() => {
    view.current?.dispatch({ effects: readOnlySlot.current.reconfigure([EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly)]) });
  }, [readOnly]);

  useEffect(() => {
    const v = view.current;
    if (v && v.state.doc.toString() !== value) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: value } });
  }, [value]);

  return <div ref={host} className="overflow-hidden rounded-xl border border-navy-800 bg-[#282c34] focus-within:ring-2 focus-within:ring-brand-500/50" />;
}

export default CodeEditor;
