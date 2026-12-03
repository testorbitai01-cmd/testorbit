import { render, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { CodeEditor } from '@/components/code/CodeEditor';

describe('CodeEditor (CodeMirror)', () => {
  it('shows the code with syntax highlighting, labelled, and reports edits', async () => {
    const onChange = vi.fn();
    const { container, rerender } = render(<CodeEditor language="python3" value={'print("hi")\n'} ariaLabel="Answer for question 1" onChange={onChange} />);
    const content = container.querySelector('.cm-content')!;
    expect(content).toHaveAttribute('aria-label', 'Answer for question 1');
    expect(content.textContent).toContain('print("hi")');
    // A new value from outside (e.g. starter code for another language) replaces the text.
    rerender(<CodeEditor language="java" value="class Main {}" ariaLabel="Answer for question 1" onChange={onChange} />);
    await waitFor(() => expect(container.querySelector('.cm-content')!.textContent).toContain('class Main {}'));
    expect(onChange).toHaveBeenCalledWith('class Main {}');
  });

  it('is read-only when asked', () => {
    const { container } = render(<CodeEditor language="sql" value="SELECT 1;" ariaLabel="Code" readOnly />);
    expect(container.querySelector('.cm-content')).toHaveAttribute('contenteditable', 'false');
  });
});
